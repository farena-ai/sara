// T212 F (W1–W6): the Work desk's parts with fakes (no real mail, web, social or Discord calls):
// inbox zero, comparison tables, sheets, agendas, social posts and support desks.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { ThreadTip } from '../src/biz/followups.ts';
import { ProductWatches } from '../src/shopping/watch.ts';
import type { Tool } from '../src/tools/types.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { agendaMarkdown, agendasFor, setAgendaEvents } from '../src/work/agenda.ts';
import { ownerDesk, setWorkDeps } from '../src/work/common.ts';
import { cellNumber, cleanColumns, compareFor, scoreRows, tableCsv } from '../src/work/compare.ts';
import { inboxZeroFor, pickUnsubscribes, unsubMethods } from '../src/work/inbox-zero.ts';
import { chartSeries, cleanDate, cleanNumber, cleanTable, columnStats, sheetsFor, tableFromJson } from '../src/work/sheets.ts';
import { socialFor } from '../src/work/social.ts';
import { supportChannelReply } from '../src/work/support-discord.ts';
import { bestPassages, HANDOVER_WORDS, passagesOf, supportFor } from '../src/work/support.ts';
import { resetWorkDeskTick, workDeskTick } from '../src/work/tick.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-04T15:00:00Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, dir };
}

/** A fake mail tool that records what it would send. */
function fakeMail(app: TestApp, name: 'mail_send' | 'mail_draft' = 'mail_send') {
  const calls: Record<string, unknown>[] = [];
  app.tools.add({ spec: { name, description: 'fake', parameters: { type: 'object', properties: {} } }, defaultPermission: 'ask', run: async (a: Record<string, unknown>) => (calls.push(a), 'ok') } as unknown as Tool);
  return calls;
}

const thread = (o: Partial<ThreadTip>): ThreadTip => ({ account: 'alex@example.com', threadId: 't1', latestId: 'm1', from: 'Sam <sam@example.org>', to: 'alex@example.com', cc: '', subject: 'Hello', date: '2026-12-03T10:00:00Z', snippet: 'Can we meet on Friday?', unread: true, count: 1, fromMe: false, headers: {}, ...o });

// ---------------------------------------------------------------- W1

test('W1 unsubscribe: List-Unsubscribe gives mailto and https ways; often-unread lists are suggested', () => {
  const m = unsubMethods('<mailto:leave@news.example.com?subject=stop>, <https://news.example.com/u/1>, <http://bad.example.com>');
  assert.deepEqual(m, [{ kind: 'email', to: 'leave@news.example.com', subject: 'stop' }, { kind: 'link', to: 'https://news.example.com/u/1' }]);
  const news = (i: number, unread: boolean) => thread({ threadId: `n${i}`, latestId: `n${i}`, from: 'Daily Deals <deals@news.example.com>', unread, headers: { 'list-unsubscribe': '<mailto:leave@news.example.com>' } });
  const got = pickUnsubscribes([news(1, true), news(2, true), news(3, false), thread({})], ['alex@example.com']);
  assert.equal(got.length, 1);
  assert.equal(got[0].sender, 'deals@news.example.com');
  assert.equal(got[0].count, 3);
  assert.equal(pickUnsubscribes([news(1, false), news(2, false), news(3, true)], []).length, 0, 'mostly read: no suggestion');
});

test('W1 drafts in his voice: the round drafts replies, nothing is sent until the plan runs; a decline puts it back', async (t) => {
  const { app } = setup(t);
  const seen: string[] = [];
  setWorkDeps(app, {
    readThreads: async () => ({ threads: [thread({}), thread({ threadId: 't2', latestId: 'm2', from: 'noreply@shop.example.com', snippet: 'Your order shipped' })], me: ['alex@example.com'], problems: [] }),
    readMessage: async () => 'Hi Alex, can we meet on Friday at 10?',
    model: async (system) => (seen.push(system), 'Friday at 10 works. Cheers, Alex'),
  });
  const z = inboxZeroFor(app);
  z.save({ flow: true, voice: 'Short. I sign off with Cheers, Alex.' });
  const sent = fakeMail(app);
  const made = await z.draftRound({ force: true });
  assert.equal(made.length, 1, 'the automated mail is left out');
  assert.equal(made[0].to, 'sam@example.org');
  assert.equal(made[0].subject, 'Re: Hello');
  assert.match(seen[0], /Cheers, Alex/, 'his own words about his voice go to the model');
  assert.equal(sent.length, 0, 'drafting sends nothing');
  assert.equal((await z.draftRound({ force: true })).length, 0, 'never twice for the same email');
  // Send: the plan marks it asked; declining puts it back.
  const plan = z.sendPlan(made[0].id);
  assert.match(plan.summary, /^SEND a reply/);
  assert.equal(z.draft(made[0].id).status, 'asked');
  z.sendDeclined(made[0].id);
  assert.equal(z.draft(made[0].id).status, 'ready');
  assert.equal(sent.length, 0);
  // Edited, then allowed: sent with his words, and learned as a sample.
  z.edit(made[0].id, { body: 'Friday at 10 is great. Cheers, Alex' });
  await z.sendPlan(made[0].id).run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body, 'Friday at 10 is great. Cheers, Alex');
  assert.equal(sent[0].reply_to, 'm1');
  assert.equal(z.draft(made[0].id).status, 'sent');
  assert.equal(z.settings().samples, 1);
  assert.throws(() => z.sendPlan(made[0].id), /already handled/);
});

test('W1 unsubscribe plan: email after the OK; a web link is only handed to him', async (t) => {
  const { app } = setup(t);
  const list = (from: string, header: string) => [1, 2, 3].map((i) => thread({ threadId: `${from}${i}`, latestId: `${from}${i}`, from, headers: { 'list-unsubscribe': header } }));
  setWorkDeps(app, { readThreads: async () => ({ threads: [...list('a@lists.example.com', '<mailto:bye@lists.example.com>'), ...list('b@web.example.com', '<https://web.example.com/out>')], me: [], problems: [] }) });
  const z = inboxZeroFor(app);
  assert.equal((await z.scanUnsubscribes()).length, 2);
  const link = z.unsubscribePlan('b@web.example.com');
  assert.equal(link.link, 'https://web.example.com/out');
  assert.equal(link.run, undefined, 'she never opens the link');
  const sent = fakeMail(app);
  const plan = z.unsubscribePlan('a@lists.example.com');
  assert.match(plan.summary, /^UNSUBSCRIBE/);
  z.unsubDeclined('a@lists.example.com');
  assert.equal(z.unsubscribes().find((s) => s.sender === 'a@lists.example.com')!.status, 'suggested');
  await z.unsubscribePlan('a@lists.example.com').run!();
  assert.equal(sent[0].to, 'bye@lists.example.com');
  assert.equal(z.unsubscribes().some((s) => s.sender === 'a@lists.example.com'), false, 'done: off the list');
  z.keep('b@web.example.com');
  assert.equal(z.unsubscribes().length, 0);
});

// ---------------------------------------------------------------- W2

test('W2 scores: price lower is better, columns by weight; cells read their first number', () => {
  assert.equal(cellNumber('1,299 USD'), 1299);
  assert.equal(cellNumber('about 12.5 h'), 12.5);
  assert.equal(cellNumber('none'), null);
  const cols = cleanColumns([{ name: 'Battery', weight: 4 }, { name: 'Weight', weight: 2, better: 'lower' }, 'Price', 'battery']);
  assert.deepEqual(cols.map((c) => c.name), ['Battery', 'Weight'], 'Price is built in; names are unique');
  const s = scoreRows(cols, [{ id: 1, price: 1000, values: { Battery: '10 h', Weight: '1.2 kg' } }, { id: 2, price: 1500, values: { Battery: '20 h', Weight: '1.0 kg' } }, { id: 3, price: null, values: {} }]);
  assert.ok(s.get(2)! > s.get(1)!, 'more battery and less weight win over a lower price here');
  assert.equal(s.get(3), 0, 'missing values count as the worst');
});

test('W2 compare: rows filled from the page (price from its data, columns by the model); a price watch only alerts', async (t) => {
  const { app } = setup(t);
  app.productWatches = new ProductWatches(app, app.store.db, async () => ({ url: '', status: 200, html: '' }) as never);
  const html = '<html><head><script type="application/ld+json">{"@type":"Product","name":"Laptop A","offers":{"@type":"Offer","price":"999.00","priceCurrency":"USD"}}</script></head><body>Battery life 14 hours. Weight 1.3 kg.</body></html>';
  const asked: string[] = [];
  setWorkDeps(app, { fetchText: async () => ({ text: html, type: 'text/html' }), model: async (_s, u) => (asked.push(u), '{"Battery": "14 h", "Weight": "1.3 kg"}') });
  const c = compareFor(app);
  const tb = c.make({ title: 'Laptops', columns: [{ name: 'Battery', weight: 4 }, { name: 'Weight', better: 'lower' }] });
  let got = c.addRow(tb.id, { name: 'Laptop A', url: 'https://shop.example.com/a' });
  got = c.addRow(tb.id, { name: 'Laptop B', price: 1200, values: { Battery: '10 h', Weight: '1.6 kg' } });
  const rowA = got.rows.find((r) => r.name === 'Laptop A')!;
  got = await c.fill(rowA.id);
  const a = got.rows.find((r) => r.id === rowA.id)!;
  assert.equal(a.price, 999);
  assert.equal(a.currency, 'USD');
  assert.equal(a.values.Battery, '14 h');
  assert.match(asked[0], /Battery life 14 hours/, 'the page text goes to the model fenced as data');
  assert.equal(got.best, rowA.id, 'cheaper, longer battery, lighter: the best fit');
  got = c.watch(rowA.id, 900);
  assert.ok(got.rows.find((r) => r.id === rowA.id)!.watchId);
  assert.equal(app.productWatches.list()[0].condition, 'price_below');
  assert.equal(app.productWatches.list()[0].threshold, 900);
  assert.match(tableCsv(got), /^Name,Price,Battery,Weight,Score,Page,Notes/);
  got = c.unwatch(rowA.id);
  assert.equal(got.rows.find((r) => r.id === rowA.id)!.watchId, null);
});

// ---------------------------------------------------------------- W3

test('W3 cleaning: spaces, empty rows and columns, duplicates, numbers, dates and headers', () => {
  assert.equal(cleanNumber('$1,299.50'), '1299.5');
  assert.equal(cleanNumber('1.299,50 €'), '1299.5');
  assert.equal(cleanNumber('(12)'), '-12');
  assert.equal(cleanNumber('12 apples'), '12 apples');
  assert.equal(cleanDate('2026-03-04'), '2026-03-04');
  const raw = { columns: ['order_id', 'amount', '', 'day'], rows: [['1', ' $10.00 ', '', 'March 4, 2026'], ['2', '$5', '', 'March 5, 2026'], ['2', '$5', '', 'March 5, 2026'], ['', '', '', '']] };
  const c = cleanTable(raw, ['trim', 'empty', 'dupes', 'numbers', 'dates', 'headers']);
  assert.deepEqual(c.columns, ['Order id', 'Amount', 'Day']);
  assert.deepEqual(c.rows, [['1', '10', '2026-03-04'], ['2', '5', '2026-03-05']]);
  assert.equal(c.report.duplicates, 1);
  assert.equal(c.report['empty rows'], 1);
  const st = columnStats(c);
  assert.equal(st[1].kind, 'number');
  assert.equal(st[1].sum, 15);
  assert.equal(st[2].kind, 'date');
  assert.deepEqual(chartSeries({ columns: ['k', 'v'], rows: [['a', '1'], ['b', '2'], ['a', '3']] }, 'k', 'v'), { labels: ['a', 'b'], values: [4, 2] });
  assert.equal(tableFromJson('f', '{"data":[{"a":1,"b":"x"},{"a":2}]}').rows.length, 2);
});

test('W3 sheets: from a file, exported; a live sheet refreshes, counts changes and tells him when asked', async (t) => {
  const { app } = setup(t);
  const s = sheetsFor(app);
  const sh = s.fromFile({ name: 'sales.csv', bytes: Buffer.from('region,amount\nNorth,"$1,000"\nSouth,$500\nNorth,$250\n') });
  assert.deepEqual(sh.columns, ['Region', 'Amount']);
  assert.deepEqual(s.chart(sh.id, { x: 'Region', y: 'Amount' }).values, [1250, 500]);
  const csv = s.export(sh.id, 'csv').bytes.toString('utf8');
  assert.match(csv, /Region,Amount/);
  assert.ok(s.export(sh.id, 'xlsx').bytes.subarray(0, 2).equals(Buffer.from('PK')), 'xlsx is a zip');
  let feed = 'name,score\nAna,3\nBo,4\n';
  setWorkDeps(app, { fetchText: async () => ({ text: feed, type: 'text/csv' }) });
  const live = await s.fromUrl({ url: 'https://data.example.com/scores.csv', everyHours: 1, alert: true });
  assert.equal(live.rowCount, 2);
  feed = 'name,score\nAna,3\nCy,5\nDee,1\n';
  const after = await s.refresh(live.id);
  assert.equal(after.rowCount, 3);
  assert.deepEqual({ added: after.history[0].added, removed: after.history[0].removed }, { added: 2, removed: 1 });
  assert.ok(app.store.listConversations().some((c) => c.title === 'Work desk'), 'the change is noted in the Work desk chat');
  await assert.rejects(s.fromUrl({ url: 'http://user:pw@data.example.com/x.csv' }), /address/i);
});

// ---------------------------------------------------------------- W4

test('W4 agenda: made from what is open with the attendees; emailing waits for the plan to run', async (t) => {
  const { app } = setup(t);
  setAgendaEvents(app, async () => [
    { id: 'ev1', title: 'Launch sync', start: '2026-12-05T10:00:00Z', attendees: ['Sam <sam@example.org>', 'alex@example.com'] },
    { id: 'ev2', title: 'Focus time', start: '2026-12-05T13:00:00Z', attendees: [] },
  ]);
  setWorkDeps(app, {
    readThreads: async () => ({ threads: [thread({ subject: 'Launch date', snippet: 'Is the 12th still ok?' })], me: [], problems: [] }),
    model: async () => '{"goal":"Agree the launch date","items":[{"topic":"Launch date","minutes":10,"owner":"Sam"},{"topic":"Open bugs","minutes":15}],"questions":["The 12th or the 19th?"],"prep":["Bug list"]}',
  });
  (app as { mailAccounts?: unknown }).mailAccounts = { list: () => [{ address: 'alex@example.com' }] };
  const ag = agendasFor(app);
  const up = await ag.upcoming();
  assert.deepEqual(up.map((u) => u.id), ['ev1'], 'only meetings with other people');
  const a = await ag.prepare('ev1', 'Agree the launch date');
  assert.equal(a.items.length, 2);
  assert.ok(a.sources.includes('1 recent emails'));
  assert.match(agendaMarkdown(a), /1\. Launch date \(10 min\) · Sam/);
  const sent = fakeMail(app);
  const plan = ag.emailPlan(a.id);
  assert.match(plan.summary, /^SEND the agenda/);
  assert.equal(sent.length, 0);
  await plan.run();
  assert.equal(sent[0].to, 'sam@example.org');
  assert.equal(ag.get(a.id).emailed, true);
  // Without a model: the open items become topics.
  setWorkDeps(app, { model: async () => undefined });
  const b = await ag.prepare('ev1');
  assert.ok(b.items.some((i) => /Launch date/.test(i.topic)));
});

// ---------------------------------------------------------------- W5

test('W5 social: places need the right target and token; posts are planned, need an OK and go out at their time', async (t) => {
  const { app, clock } = setup(t);
  const posted: { kind: string; text: string; image: boolean }[] = [];
  setWorkDeps(app, {
    post: async (c, text, image) => (posted.push({ kind: c.kind, text, image: Boolean(image) }), { url: 'https://social.example.com/p/1' }),
    model: async () => '[{"text":"Raid night is back on Thursday!","image":"a guild banner"},{"text":"Two days to raid night.","image":""}]',
    makeImage: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  });
  const so = socialFor(app);
  assert.throws(() => so.addChannel({ kind: 'discord', target: 'general' }), /channel id/);
  assert.throws(() => so.addChannel({ kind: 'mastodon', target: 'https://mastodon.example.com' }), /token/);
  const ch = so.addChannel({ kind: 'mastodon', label: 'Guild', target: 'https://mastodon.example.com/@guild', secret: 'tok-test' });
  assert.equal(ch.target, 'https://mastodon.example.com');
  assert.equal(ch.hasSecret, true);
  const plan = await so.plan({ channelId: ch.id, topic: 'raid night', count: 2, everyDays: 2, start: '2026-12-05T18:00:00Z' });
  assert.equal(plan.length, 2);
  assert.equal(plan[1].scheduledAt, '2026-12-07T18:00:00.000Z');
  assert.throws(() => so.edit(plan[0].id, { text: 'x'.repeat(501) }), /500/);
  await so.makeImage(plan[0].id, 'a guild banner');
  assert.equal(so.get(plan[0].id).hasImage, true);
  // No OK: the tick posts nothing, and publish refuses.
  clock.now = new Date('2026-12-05T19:00:00Z');
  await so.due(clock.now);
  assert.equal(posted.length, 0);
  await assert.rejects(so.publish(plan[0].id), /no OK/);
  // Ask, decline: back to a draft.
  so.askPlan(plan[0].id);
  so.declined(plan[0].id);
  assert.equal(so.get(plan[0].id).status, 'draft');
  // Ask, allow: it is due, so it goes out now, with its picture.
  const p = so.askPlan(plan[0].id);
  assert.match(p.summary, /^POST to Guild/);
  assert.match(await p.run(), /Posted to Guild/);
  assert.deepEqual(posted[0], { kind: 'mastodon', text: 'Raid night is back on Thursday!', image: true });
  // The second one, allowed now, waits for its time.
  assert.match(await so.askPlan(plan[1].id).run(), /goes out/);
  assert.equal(posted.length, 1);
  clock.now = new Date('2026-12-07T18:05:00Z');
  await so.due(clock.now);
  assert.equal(posted.length, 2);
  assert.equal(so.get(plan[1].id).status, 'posted');
  // A change after the OK needs a new OK.
  const d = so.draft({ channelId: ch.id, text: 'One more', scheduledAt: '2026-12-08T09:00:00Z' });
  await so.askPlan(d.id).run();
  assert.equal(so.get(d.id).status, 'approved');
  so.edit(d.id, { text: 'One more, changed' });
  assert.equal(so.get(d.id).status, 'draft');
  clock.now = new Date('2026-12-08T10:00:00Z');
  await so.due(clock.now);
  assert.equal(posted.length, 2, 'the changed post did not go out');
  assert.throws(() => so.removeChannel(9999), /Not found/);
});

test('W5 pictures follow the GPU rule: ComfyUI without a GPU host shows the Connect card, never the CPU', async (t) => {
  const { app } = setup(t);
  app.settings.update({ photo: { engine: 'comfyui' } } as never);
  const so = socialFor(app);
  const r = await so.imageReady();
  assert.equal(r.ok, false);
  const ch = so.addChannel({ kind: 'manual', label: 'Me' });
  const p = so.draft({ channelId: ch.id, text: 'Hello' });
  await assert.rejects(so.makeImage(p.id, 'a cat'), (e: Error) => e.message.length > 0);
  assert.equal(so.get(p.id).hasImage, false);
});

// ---------------------------------------------------------------- W6

test('W6 passages and handover words', () => {
  const ps = passagesOf('README.md', '# Install\nRun the installer and pick a folder for your data.\n\n# Reset password\nOpen Settings, then Account, then Reset password. A link comes by email.');
  assert.equal(ps.length, 2);
  assert.equal(bestPassages('How do I reset my password?', ps)[0].heading, 'Reset password');
  assert.equal(bestPassages('weather tomorrow', ps).length, 0);
  assert.ok(HANDOVER_WORDS.test('I want a refund'));
  assert.ok(HANDOVER_WORDS.test('can I talk to a person'));
  assert.equal(HANDOVER_WORDS.test('how do I install it'), false);
});

function supportSetup(t: { after: (fn: () => void) => void }) {
  const s = setup(t);
  const pid = s.app.planner!.projectId('Widget')!;
  s.app.planner!.updateProject(pid, { workspace: 'widget' });
  const ws = workspaceDir(workspacesBase(s.app), 'widget');
  writeFileSync(join(ws, 'README.md'), '# Widget\nWidget keeps your notes.\n\n# Reset password\nOpen Settings, then Account, then Reset password. A reset link comes by email within a minute.\n');
  return { ...s, pid };
}

test('W6 support: answers only from the docs, hands over the rest, and email answers wait for his OK', async (t) => {
  const { app, pid } = supportSetup(t);
  const asked: string[] = [];
  setWorkDeps(app, { model: async (system) => (asked.push(system), /Reset password/.test(system) ? 'Open Settings, then Account, then Reset password.' : 'HANDOVER') });
  const su = supportFor(app);
  assert.throws(() => su.save({ name: 'Widget help' }), /project or at least one/);
  const d = su.save({ name: 'Widget help', projectId: pid, discord: '123456789012345678', email: 'help@widget.example.com' });
  assert.throws(() => su.save({ name: 'Other', projectId: pid, discord: '123456789012345678' }), /another support desk/);
  const a = await su.answer(d, 'How do I reset my password?');
  assert.equal(a.handover, false);
  assert.deepEqual(a.handover === false && a.sources, ['README.md']);
  assert.match(asked[0], /ONLY from the documentation/);
  assert.equal((await su.answer(d, 'Can I get a refund?')).handover, true, 'refunds are always his');
  assert.equal((await su.answer(d, 'What is the weather on Mars?')).handover, true, 'not in the docs');
  // Discord: auto on answers as a labelled AI; a handover answers with a line and makes a ticket.
  const reply = await supportChannelReply(app, '123456789012345678', 'kim', 'How do I reset my password?');
  assert.match(String(reply), /AI answer from the Widget help docs/);
  assert.match(String(await supportChannelReply(app, '123456789012345678', 'kim', 'I want to talk to a person')), /passed your question/);
  assert.equal(await supportChannelReply(app, '999999999999', 'kim', 'hi'), false, 'another channel: the bridge goes on as before');
  // Auto off: the answer waits as a draft.
  su.save({ discordAuto: false }, d.id);
  assert.equal(await supportChannelReply(app, '123456789012345678', 'kim', 'How do I reset my password?'), undefined);
  assert.ok(su.tickets().some((x) => x.status === 'draft' && x.channel === 'discord'));
  // Mail to the support address: a ticket with a drafted answer; sent only when the plan runs.
  setWorkDeps(app, { readThreads: async () => ({ threads: [thread({ latestId: 'q1', to: 'help@widget.example.com', subject: 'Password', snippet: 'How do I reset my password?' })], me: [], problems: [] }), readMessage: async () => 'How do I reset my password?' });
  const made = await su.mailRound({ force: true });
  assert.equal(made.length, 1);
  assert.equal(made[0].status, 'draft');
  assert.equal((await su.mailRound({ force: true })).length, 0, 'once per email');
  const sent = fakeMail(app);
  const plan = su.replyPlan(made[0].id, 'Open Settings, Account, Reset password.');
  assert.match(plan.summary, /^SEND a support answer/);
  su.declined(made[0].id);
  assert.equal(su.ticket(made[0].id).status, 'draft');
  await su.replyPlan(made[0].id, 'Open Settings, Account, Reset password.').run();
  assert.equal(sent[0].to, 'sam@example.org');
  assert.equal(sent[0].reply_to, 'q1');
  assert.equal(su.ticket(made[0].id).status, 'sent');
  // The website widget gets passages only from desks ticked for it.
  assert.equal(su.widgetPassages('reset password').length, 0);
  su.save({ widget: true }, d.id);
  assert.ok(su.widgetPassages('reset password')[0].includes('Reset password'));
});

test('W6 Discord replies to a handover go out only through the plan (a fake poster)', async (t) => {
  const { app, pid } = supportSetup(t);
  const posts: string[] = [];
  setWorkDeps(app, { model: async () => 'HANDOVER', post: async (_c, text) => (posts.push(text), {}) });
  const su = supportFor(app);
  su.save({ name: 'Widget help', projectId: pid, discord: '123456789012345678' });
  await supportChannelReply(app, '123456789012345678', 'kim', 'Please cancel my subscription');
  const tk = su.tickets()[0];
  assert.equal(tk.status, 'handover');
  assert.equal(posts.length, 0);
  await su.replyPlan(tk.id, 'Done, Kim: it ends this month.').run();
  assert.deepEqual(posts, ['kim: Done, Kim: it ends this month.']);
});

// ---------------------------------------------------------------- the owner's only

test('the desk is the owner\'s only: a member, the demo and off the record get none; the tick skips them', async (t) => {
  const { app } = setup(t);
  assert.equal(ownerDesk(app), true);
  assert.equal(ownerDesk({ ...app, member: {} } as never), false);
  assert.equal(ownerDesk({ ...app, demo: true } as never), false);
  assert.equal(ownerDesk({ ...app, offRecord: true } as never), false);
  assert.equal(await supportChannelReply({ ...app, member: {} } as never, '1', 'x', 'y'), false);
  resetWorkDeskTick();
  await workDeskTick(app, new Date(NOW));
  assert.equal(app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'social_posts'").get(), undefined, 'an unused part makes no table');
});
