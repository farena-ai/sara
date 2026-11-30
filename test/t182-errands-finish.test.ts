// T182 (C20, docs/ERRANDS.md "Booking to the end"): errands start to finish. "Find me a plumber who
// can come Thursday and book it" runs to a booked time in the Planner; "get three quotes for the car
// insurance" searches online, asks each insurer with one OK on the exact words, waits for every quote
// and lines the prices up; the person may change an email's words before it goes; with no mailbox
// they send it themselves and tell her the answer; the final summary comes back to the chat it was
// started in. She never pays. A fake clock, fake tools and fake turns; no network, no model.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { goalFacts, priceIn, slotForPlanner, timesIn } from '../src/errand-goal.ts';
import { Errands } from '../src/errands.ts';
import type { Tool } from '../src/tools/types.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

type Call = { name: string; args: Record<string, unknown> };

function fakeTool(name: string, calls: Call[], out: (a: Record<string, unknown>) => string, perm: Tool['defaultPermission'] = 'auto'): Tool {
  return { spec: { name, description: name, parameters: { type: 'object', properties: {} } }, defaultPermission: perm, summarize: () => name, run: async (args) => (calls.push({ name, args }), out(args)) };
}

const PLUMBERS = 'Places within 5 mi:\n- Ace Plumbing (plumber) 1.0 mi, ace@plumb.example, +1 512 555 0111\n- Pipe Pros (plumber) 2.0 mi, pros@pipe.example\n- Drain Co (plumber) 3.0 mi, https://drain.example';
const INSURERS = 'Results:\n- Safe Auto Cover: quotes@safeauto.example https://safeauto.example\n- Road Mutual: hello@roadmutual.example\n- Lane Insure: sales@lane.example';

function rig(t: TestContext, o: { mail?: boolean } = {}) {
  const { dir, cleanup } = tempDir();
  // Monday 2026-11-16, 9 am in Chicago.
  const clock = { now: new Date('2026-11-16T15:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'America/Chicago' });
  const calls: Call[] = [];
  const sent: Record<string, unknown>[] = [];
  app.tools.add(fakeTool('stores_near', calls, () => PLUMBERS));
  app.tools.add(fakeTool('web_search', calls, () => INSURERS));
  app.tools.add(fakeTool('compare', calls, (a) => `| name | Price |\n${(a.items as { name: string; values: Record<string, string> }[]).map((x) => `| ${x.name} | ${x.values.Price ?? ''} |`).join('\n')}`));
  if (o.mail !== false) app.tools.add(fakeTool('mail_send', calls, (a) => (sent.push(a), `Sent from alex@example.test to ${String(a.to)}.\nVerified: the mail server accepted it (id s${sent.length}).`), 'ask'));
  const pushed: { title: string; body: string }[] = [];
  const errands = new Errands(app, app.store.db, {
    runTask: async () => ({ reply: 'Checked their pages: all three answer by email.' }),
    notify: async (title, body) => void pushed.push({ title, body }),
    quiet: () => false,
    ownAddresses: () => ['alex@example.test'],
  });
  app.errands = errands;
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, errands, calls, sent, pushed };
}

async function drive(e: Errands, id: number, max = 12): Promise<void> {
  for (let i = 0; i < max; i++) {
    const before = JSON.stringify(e.get(id));
    await e.advance(id);
    if (JSON.stringify(e.get(id)) === before) return;
  }
}

const mail = (id: string, from: string, subject: string, text: string, at: Date) => ({ account: 'alex@example.test', id, from, subject, date: at.toISOString(), text });

test('T182 reading the goal and the answers: service, day, how many; offered times and prices', () => {
  assert.deepEqual(goalFacts('find me a plumber who can come Thursday and book it'), { service: 'plumber', when: 'Thursday' });
  assert.deepEqual(goalFacts('get three quotes for the car insurance'), { service: 'car insurance', count: '3' });
  assert.deepEqual(goalFacts('book an oil change this week'), { service: 'oil change', when: 'this week' });
  assert.deepEqual(goalFacts('what is on today?').service, undefined);
  assert.deepEqual(timesIn('We can come Thursday at 10am or 2:30 pm. Call-out is $95.'), ['Thursday 10 AM', 'Thursday 2:30 PM']);
  assert.deepEqual(timesIn('Thu 9:00 works, or Fri, 11 a.m.'), ['Thu 9:00', 'Fri 11 AM']);
  assert.deepEqual(timesIn('No times in here, only 3 vans.'), []);
  assert.equal(priceIn('Our quote is $84.20 a month, or $960 per year.'), '$84.20 a month');
  assert.equal(priceIn('no price'), undefined);
  assert.equal(slotForPlanner('Thu 2:30 PM'), 'thursday 2:30 pm');
  assert.equal(slotForPlanner('Thursday at 10 a.m.'), 'thursday 10 am');
});

test('T182 the plumber on Thursday, start to finish: exact words, edited before it goes, the time picked, confirmed, in the Planner, summary back in the chat', async (t) => {
  const r = rig(t);
  const chat = r.app.store.createConversation({ title: 'Morning chat' });
  const e = r.errands.start({ goal: 'find me a plumber who can come Thursday and book it' }, { by: 'chat', conversationId: chat.id });
  assert.equal(e.template, 'book');
  assert.equal(e.facts.service, 'plumber');
  assert.equal(e.facts.when, 'Thursday');
  assert.deepEqual(e.steps.map((s) => s.kind), ['research', 'research', 'decide', 'message', 'wait', 'decide', 'message', 'plan']);
  assert.match(r.errands.planText({ goal: e.goal }), /Confirm the time with them \(asks you before\)/);
  await drive(r.errands, e.id);
  let x = r.errands.get(e.id)!;
  assert.equal(r.calls[0]!.name, 'stores_near');
  assert.equal(r.calls[0]!.args.kind, 'plumber', 'the service from the goal');
  assert.deepEqual(x.steps[2]!.options, ['Ace Plumbing', 'Pipe Pros', 'Drain Co']);
  await r.errands.approve(e.id, { choice: 'Ace Plumbing' });
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  // The booking request waits with its exact words: to, subject and body.
  assert.equal(x.status, 'waiting_you');
  assert.equal(x.steps[3]!.pending, 'send');
  assert.equal(x.steps[3]!.draft!.to, 'ace@plumb.example');
  assert.match(x.needs!, /ace@plumb\.example/);
  assert.match(x.needs!, /appointment \(plumber\) for Thursday/);
  assert.equal(x.needs!.includes(x.steps[3]!.draft!.body), true, 'the card holds the whole email');
  assert.equal(r.sent.length, 0, 'nothing goes out before the OK');
  // The person changes the words; what goes is what they approved.
  const mine = 'Hello,\n\nCould someone come Thursday morning about a leaking kitchen tap? What would it cost?\n\nThanks,\nAlex';
  await r.errands.approve(e.id, { body: mine, subject: 'Leaking tap: Thursday?' });
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0]!.body, mine);
  assert.equal(r.sent[0]!.subject, 'Leaking tap: Thursday?');
  assert.ok(r.errands.get(e.id)!.log.some((l) => /changed the email/.test(l.text)));
  await drive(r.errands, e.id);
  assert.equal(r.errands.get(e.id)!.status, 'waiting_others');
  // Their answer offers two times and a price.
  const hit = r.errands.observeMail(mail('r1', 'Ace Plumbing <ace@plumb.example>', 'Re: Leaking tap: Thursday?', 'Hi Alex, we can come Thursday at 10am or 2:30 pm. Call-out is $95.\n\nOn Mon, Alex wrote:\n> Could someone come Friday at 8am?', r.clock.now));
  assert.deepEqual(hit, [e.id]);
  x = r.errands.get(e.id)!;
  assert.deepEqual(x.replies[0]!.times, ['Thursday 10 AM', 'Thursday 2:30 PM'], 'times from their own words, not the quoted part');
  assert.equal(x.replies[0]!.price, '$95');
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  assert.equal(x.steps[5]!.pending, 'decide');
  assert.deepEqual(x.steps[5]!.options, ['Thursday 10 AM', 'Thursday 2:30 PM']);
  assert.match(x.needs!, /They offered/);
  await r.errands.approve(e.id, { choice: 'Thursday 2:30 PM' });
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  // The confirmation is outward too: it asks, with its exact words, to the one who answered.
  assert.equal(x.steps[6]!.pending, 'send');
  assert.equal(x.steps[6]!.draft!.to, 'ace@plumb.example');
  assert.equal(x.steps[6]!.draft!.subject, 'Re: Leaking tap: Thursday?');
  assert.match(x.steps[6]!.draft!.body, /Thursday 2:30 PM works for me/);
  assert.equal(r.sent.length, 1, 'the confirmation waits for the OK');
  await r.errands.approve(e.id);
  assert.equal(r.sent.length, 2);
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  // In the Planner at Thursday 2:30 pm Chicago time, read back as evidence.
  const plan = x.steps[7]!;
  assert.equal(plan.status, 'done');
  const task = r.app.planner!.task(plan.taskId!)!;
  assert.equal(task.dueAt, '2026-11-19T20:30:00.000Z');
  assert.match(task.title, /plumber · Ace Plumbing/);
  assert.match(task.notes ?? '', /\+1 512 555 0111/);
  assert.equal(plan.evidence?.verified, 'verified');
  assert.match(plan.evidence!.line!, /read the to-do back from your Planner/);
  assert.equal(x.status, 'done');
  assert.match(x.summary!, /Ace Plumbing \(\$95\)/);
  assert.match(x.summary!, /Time: Thursday 2:30 PM \(in your Planner\)/);
  assert.equal(x.spent, 0, 'she never pays');
  // The final summary is in its own chat and back in the chat it was started from.
  const back = r.app.store.messages(chat.id).filter((m) => m.role === 'assistant');
  assert.ok(back.some((m) => /Errand done/.test(m.content) && /Thursday 2:30 PM/.test(m.content)));
  assert.ok(r.pushed.some((p) => /Errand done/.test(p.title)));
});

test('T182 three quotes for the car insurance: found online, one OK on the exact words for all three, every quote waited for, prices compared', async (t) => {
  const r = rig(t);
  const e = r.errands.start({ goal: 'get three quotes for the car insurance' });
  assert.equal(e.template, 'quotes');
  assert.equal(e.facts.service, 'car insurance');
  assert.equal(e.facts.count, '3');
  assert.equal(e.steps[0]!.tool, 'web_search', 'insurers are found online, not around the corner');
  await drive(r.errands, e.id);
  let x = r.errands.get(e.id)!;
  assert.ok(!r.calls.some((c) => c.name === 'stores_near'));
  assert.match(String(r.calls[0]!.args.query), /car insurance quote/);
  assert.equal(x.steps[2]!.pending, 'send');
  assert.equal(x.steps[2]!.draft!.to, 'quotes@safeauto.example, hello@roadmutual.example, sales@lane.example');
  assert.match(x.steps[2]!.draft!.body, /quote for car insurance/);
  await r.errands.approve(e.id);
  assert.deepEqual(r.sent.map((s) => s.to), ['quotes@safeauto.example', 'hello@roadmutual.example', 'sales@lane.example'], 'each insurer on their own');
  await drive(r.errands, e.id);
  const subject = r.errands.get(e.id)!.facts.subject!;
  r.errands.observeMail(mail('q1', 'Safe Auto <quotes@safeauto.example>', `Re: ${subject}`, 'Your quote is $84.20 a month.', r.clock.now));
  r.errands.observeMail(mail('q2', 'Road Mutual <hello@roadmutual.example>', `Re: ${subject}`, 'We can do $960 per year, fully comprehensive.', r.clock.now));
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  assert.equal(x.status, 'waiting_others', 'still waiting for the third quote');
  r.errands.observeMail(mail('q3', 'Lane Insure <sales@lane.example>', `Re: ${subject}`, 'Quote: $1,020 per year.', r.clock.now));
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  assert.equal(x.steps[4]!.pending, 'decide');
  const cmp = r.calls.find((c) => c.name === 'compare')!;
  assert.deepEqual((cmp.args.items as { values: Record<string, string> }[]).map((i) => i.values.Price), ['$84.20 a month', '$960 per year', '$1,020 per year']);
  await r.errands.approve(e.id, { choice: 'Road Mutual' });
  x = r.errands.get(e.id)!;
  assert.equal(x.status, 'done');
  assert.match(x.summary!, /Safe Auto Cover \(\$84\.20 a month\)/);
  assert.match(x.summary!, /Your choice: Road Mutual/);
  assert.equal(x.spent, 0, 'buying the policy stays with the person');
});

test('T182 no mailbox: the exact words to send yourself, then you tell her their answer; the time comes from it', async (t) => {
  const r = rig(t, { mail: false });
  const e = r.errands.start({ goal: 'find me a plumber who can come Thursday and book it' });
  await drive(r.errands, e.id);
  await r.errands.approve(e.id, { choice: 'Pipe Pros' });
  await drive(r.errands, e.id);
  let x = r.errands.get(e.id)!;
  assert.equal(x.steps[3]!.pending, 'confirm');
  assert.match(x.needs!, /No mailbox is connected/);
  assert.match(x.needs!, /pros@pipe\.example/);
  assert.match(x.needs!, /appointment \(plumber\) for Thursday/, 'the words to send are on the card');
  await r.errands.approve(e.id, { note: 'sent from my phone' });
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  assert.equal(x.steps[4]!.pending, 'reply', 'the wait asks her person for their answer instead of being skipped');
  await assert.rejects(r.errands.approve(e.id), /Say what they answered/);
  await r.errands.approve(e.id, { note: 'They texted: Friday 9am works, $120 call-out.' });
  x = r.errands.get(e.id)!;
  assert.equal(x.replies[0]!.price, '$120');
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  assert.deepEqual(x.steps[5]!.options, ['Friday 9 AM']);
  await r.errands.approve(e.id, { choice: 'Friday 9 AM' });
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  // Nothing went by email, so the confirmation is skipped; the Planner still gets it.
  assert.equal(x.steps[6]!.status, 'skipped');
  assert.equal(x.steps[7]!.status, 'done');
  assert.equal(r.app.planner!.task(x.steps[7]!.taskId!)!.dueAt, '2026-11-20T15:00:00.000Z');
  assert.equal(x.status, 'done');
});

test('T182 booked on a call: the time from the person’s note; the Planner tool set to never hands it to them', async (t) => {
  const r = rig(t);
  r.app.settings.update({ toolPermissions: { todo: 'never' } });
  const e = r.errands.start({ goal: 'book a plumber', template: 'book' });
  // A place with only a phone number: the booking becomes a call script (calling is not set up).
  r.app.tools.add(fakeTool('stores_near', r.calls, () => 'Places:\n- Only Phone Plumbing (plumber) +1 512 555 0199\n- Another Phone Co (plumber) +1 512 555 0198'));
  await drive(r.errands, e.id);
  await r.errands.approve(e.id, { choice: 'Only Phone Plumbing' });
  await drive(r.errands, e.id);
  let x = r.errands.get(e.id)!;
  assert.equal(x.steps[3]!.kind, 'call');
  await r.errands.approve(e.id, { note: 'Booked for Thursday 9 AM' });
  await drive(r.errands, e.id);
  x = r.errands.get(e.id)!;
  assert.equal(x.facts.slot, 'Thursday 9 AM');
  assert.equal(x.steps[6]!.status, 'skipped', 'booked by phone: nothing to confirm by email');
  assert.equal(x.steps[7]!.pending, 'confirm', 'the Planner tool is off: she hands it over');
  assert.match(x.needs!, /Put it in your calendar yourself/);
  assert.equal(r.app.planner!.tasks({ status: 'all' }).length, 0);
  await r.errands.approve(e.id);
  assert.equal(r.errands.get(e.id)!.status, 'done');
});

test('T182 wiring: the Planner card, the editable email, the route and the strings', () => {
  const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
  assert.match(read('web', 'index.html'), /<section id="pl-errands"/);
  assert.match(read('web', 'app.js'), /renderPlannerErrands\(\)/);
  assert.match(read('src', 'routes', 'errands.ts'), /typeof x\.body === 'string'/);
  for (const lang of ['es', 'fr', 'de', 'pt-BR', 'it']) {
    const d = JSON.parse(read('web', 'i18n', `${lang}.json`)) as Record<string, string>;
    for (const s of ['Pick the time that works', 'Confirm the time with them', 'Put it in your Planner', 'Find providers online', 'They offered: {options}. Which time works?', 'Time: {slot}', 'What they said', 'The email she will send']) assert.ok(d[s] && d[s] !== s, `${lang}: ${s}`);
  }
});
