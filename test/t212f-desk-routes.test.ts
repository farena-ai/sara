// T212 F (W1–W6): the Work desk through the real server (owner only; a member and the demo get 403),
// the approval cards (Deny puts things back, Allow does it), the meeting follow-up and to-the-board
// changes, the chat tools and the Discord support hook. Fakes only: no real mail, social or Discord.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DISCORD_VAULT, DiscordBridge, type GatewaySocket } from '../src/bridges/discord.ts';
import { boardFor } from '../src/board.ts';
import { Meetings } from '../src/meetings.ts';
import type { Tool } from '../src/tools/types.ts';
import { createWorkDeskTools, WORK_DESK_TOOLS } from '../src/tools/work-desk.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { setAgendaEvents } from '../src/work/agenda.ts';
import { NO_MAILBOX, setWorkDeps } from '../src/work/common.ts';
import { supportFor } from '../src/work/support.ts';
import { monoWav } from './fixtures/s2-audio.ts';
import { routeServer } from './helpers/route.ts';
import { listen, makeApp, readBody, tempDir, text, type TestApp } from './helpers.ts';

function fakeMail(app: TestApp) {
  const calls: Record<string, unknown>[] = [];
  app.tools.add({ spec: { name: 'mail_send', description: 'fake', parameters: { type: 'object', properties: {} } }, defaultPermission: 'ask', run: async (a: Record<string, unknown>) => (calls.push(a), 'ok') } as unknown as Tool);
  return calls;
}
const until = async <T>(f: () => T | undefined | Promise<T | undefined>, ms = 4000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const v = await f();
    if (v) return v;
  }
  throw new Error('timed out');
};

test('desk routes: a member and the demo are refused; the owner gets every part', async (t) => {
  for (const mode of ['member', 'demo'] as const) {
    const s = await routeServer(t, { mode });
    for (const [path, method] of [['/desk', 'GET'], ['/desk/inbox', 'GET'], ['/desk/compare', 'POST'], ['/desk/social/channels', 'POST'], ['/desk/support/desks', 'POST']] as const) {
      const r = await s.call(path, { method, ...(method === 'POST' ? { body: { title: 'x' } } : {}) });
      assert.equal(r.status, 403, `${mode} ${method} ${path}`);
      if (mode === 'member') assert.equal(r.json.ownerOnly, true);
    }
  }
  const s = await routeServer(t);
  const r = await s.call('/desk');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { inbox: { drafts: 0, unsubscribes: 0 }, compare: 0, sheets: 0, social: 0, support: 0 });
  for (const p of ['/desk/inbox', '/desk/compare', '/desk/sheets', '/desk/agenda', '/desk/social', '/desk/support']) assert.equal((await s.call(p)).status, 200, p);
  assert.equal((await s.call('/desk/nothing')).status, 404);
});

test('desk routes W1: Send makes an approval card; Deny puts the draft back, Allow sends it', async (t) => {
  const s = await routeServer(t, {
    setup: (app) => {
      app.settings.update({ ownerName: 'Alex' } as never);
      setWorkDeps(app, {
        readThreads: async () => ({ threads: [{ account: 'alex@example.com', threadId: 't', latestId: 'm1', from: 'Sam <sam@example.org>', to: 'alex@example.com', cc: '', subject: 'Lunch?', date: '2026-11-29T10:00:00Z', snippet: 'Lunch on Friday?', unread: true, count: 1, fromMe: false, headers: {} }], me: ['alex@example.com'], problems: [] }),
        readMessage: async () => 'Lunch on Friday?',
        model: async () => 'Friday works. Cheers, Alex',
      });
    },
  });
  const sent = fakeMail(s.app);
  const run = await s.call('/desk/inbox/run', { method: 'POST', body: {} });
  assert.equal(run.json.made, 1);
  const id = (run.json.drafts as { id: number }[])[0].id;
  const ask = await s.call(`/desk/inbox/drafts/${id}/send`, { method: 'POST', body: {} });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.approvalId, 'an approval card');
  assert.equal(sent.length, 0, 'nothing sent before the OK');
  const conv = String(ask.json.conversationId);
  assert.equal(s.app.store.getConversation(conv)?.title, 'Work desk');
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: false } });
  await until(async () => ((await s.call('/desk/inbox')).json.drafts as { status: string }[])[0]?.status === 'ready');
  assert.equal(sent.length, 0);
  const ask2 = await s.call(`/desk/inbox/drafts/${id}/send`, { method: 'POST', body: {} });
  await s.call(`/approvals/${ask2.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => sent.length === 1);
  assert.equal(sent[0].to, 'sam@example.org');
  await until(async () => ((await s.call('/desk/inbox')).json.drafts as unknown[]).length === 0);
});

test('desk routes W2/W3: a comparison with a CSV download; a sheet from an upload with stats, chart and exports', async (t) => {
  const s = await routeServer(t);
  const tb = await s.call('/desk/compare', { method: 'POST', body: { title: 'Vendors', kind: 'vendor', columns: [{ name: 'Support hours', weight: 3 }] } });
  assert.equal(tb.status, 201);
  const id = (tb.json.table as { id: number }).id;
  await s.call(`/desk/compare/${id}/rows`, { method: 'POST', body: { name: 'Acme', price: 100, values: { 'Support hours': '24' } } });
  await s.call(`/desk/compare/${id}/rows`, { method: 'POST', body: { name: 'Bolt', price: 80, values: { 'Support hours': '8' } } });
  const got = (await s.call(`/desk/compare/${id}`)).json.table as { rows: { score: number }[]; best: number };
  assert.equal(got.rows.length, 2);
  assert.ok(got.best);
  const csv = await fetch(`${s.base}/api/desk/compare/${id}/csv`, { headers: { authorization: `Bearer ${s.auth.newToken}` } });
  assert.match(await csv.text(), /Acme,100,24/);
  const up = await s.call('/desk/sheets', { method: 'POST', body: { name: 'hours.csv', data: Buffer.from('who,hours\nAna,3\nBo,4\nAna,2\n').toString('base64') } });
  assert.equal(up.status, 201);
  const sid = (up.json.sheet as { id: number }).id;
  const stats = (await s.call(`/desk/sheets/${sid}/stats`)).json.stats as { name: string; sum?: number }[];
  assert.equal(stats.find((c) => c.name === 'Hours')!.sum, 9);
  const chart = (await s.call(`/desk/sheets/${sid}/chart?x=Who&y=Hours`)).json.chart as { labels: string[]; values: number[] };
  assert.deepEqual(chart, { labels: ['Ana', 'Bo'], values: [5, 4], x: 'Who', y: 'Hours', fn: 'sum' });
  const xl = await fetch(`${s.base}/api/desk/sheets/${sid}/export?format=xlsx`, { headers: { authorization: `Bearer ${s.auth.newToken}` } });
  assert.equal(xl.status, 200);
  assert.match(xl.headers.get('content-disposition') ?? '', /hours\.xlsx/);
  assert.equal((await s.call('/desk/sheets', { method: 'POST', body: {} })).status, 400);
});

test('desk routes W5: Ask to post is an approval card; Allow posts through the (fake) service', async (t) => {
  const posted: string[] = [];
  const s = await routeServer(t, { setup: (app) => setWorkDeps(app, { post: async (_c, text) => (posted.push(text), { url: 'https://social.example.com/1' }) }) });
  const ch = await s.call('/desk/social/channels', { method: 'POST', body: { kind: 'bluesky', label: 'Guild', target: '@guild.example.com', secret: 'app-pass-test' } });
  assert.equal(ch.status, 201);
  const cid = (ch.json.channel as { id: number }).id;
  const p = await s.call('/desk/social/posts', { method: 'POST', body: { channelId: cid, text: 'Raid night tonight!' } });
  const pid = (p.json.post as { id: number }).id;
  assert.equal((await s.call('/desk/social/posts', { method: 'POST', body: { channelId: cid, text: 'x'.repeat(301) } })).status, 400, 'Bluesky takes 300');
  const ask = await s.call(`/desk/social/posts/${pid}/ask`, { method: 'POST', body: {} });
  assert.ok(ask.json.approvalId);
  assert.equal((await s.call(`/desk/social/posts/${pid}`, { method: 'DELETE' })).status, 409, 'a post waiting for the OK stays');
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => posted.length === 1);
  assert.deepEqual(posted, ['Raid night tonight!']);
  const pic = await fetch(`${s.base}/api/desk/social/posts/${pid}/image`, { method: 'PUT', headers: { authorization: `Bearer ${s.auth.newToken}` }, body: new Uint8Array([1, 2, 3]) });
  assert.equal(pic.status, 409, 'a posted post is done');
  assert.equal(s.app.vault.get('desk.social.1'), 'app-pass-test', 'the app password is in the secret store');
});

test('desk routes W6: a support reply is an approval card; Deny keeps his answer as a draft', async (t) => {
  const posts: string[] = [];
  const s = await routeServer(t, { setup: (app) => setWorkDeps(app, { model: async () => 'HANDOVER', post: async (_c, text) => (posts.push(text), {}) }) });
  const pid = s.app.planner!.projectId('Widget')!;
  s.app.planner!.updateProject(pid, { workspace: 'widget' });
  writeFileSync(join(workspaceDir(workspacesBase(s.app), 'widget'), 'README.md'), '# Widget\nWidget keeps your notes safe and in sync.\n');
  const d = await s.call('/desk/support/desks', { method: 'POST', body: { name: 'Widget help', projectId: pid, discord: '123456789012345678' } });
  assert.equal(d.status, 201);
  const tryIt = await s.call(`/desk/support/desks/${(d.json.desk as { id: number }).id}/try`, { method: 'POST', body: { question: 'I want my money back' } });
  assert.equal((tryIt.json.answer as { handover: boolean }).handover, true);
  await supportFor(s.app).onDiscord('123456789012345678', 'kim', 'Please cancel my account');
  const tk = ((await s.call('/desk/support')).json.tickets as { id: number; status: string }[])[0];
  assert.equal(tk.status, 'handover');
  const ask = await s.call(`/desk/support/tickets/${tk.id}/reply`, { method: 'POST', body: { text: 'Done, it ends this month.' } });
  assert.ok(ask.json.approvalId);
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: false } });
  await until(() => supportFor(s.app).ticket(tk.id).status === 'draft');
  assert.equal(posts.length, 0);
  const ask2 = await s.call(`/desk/support/tickets/${tk.id}/reply`, { method: 'POST', body: { text: 'Done, it ends this month.' } });
  await s.call(`/approvals/${ask2.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => posts.length === 1);
  assert.equal(supportFor(s.app).ticket(tk.id).status, 'sent');
});

test('W4 meetings: action items go to the board on request; a follow-up email is an approval card first', async (t) => {
  const s = await routeServer(t, {
    now: new Date('2026-11-16T12:00:00Z'),
    setup: (app) => {
      app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', voice: { stt: 'local', tts: 'local' } } as never);
      (app as { voice?: unknown }).voice = { available: { stt: true, tts: true }, transcribe: async () => 'Words.' };
      app.meetings = new Meetings(app, app.store.db, { events: async () => [{ id: 'e1', title: 'Launch sync', start: '2026-11-16T11:30:00Z', end: '2026-11-16T13:00:00Z', allDay: false, attendees: ['dana@acme.test'], account: 'Home' }] });
    },
  });
  t.after(() => s.app.meetings?.close());
  const sent: Record<string, unknown>[] = [];
  (s.app as { mailAccounts?: unknown }).mailAccounts = { list: () => [], default: () => ({ id: 'a' }), provider: () => ({ send: async (x: Record<string, unknown>) => (sent.push(x), 'ok') }) };
  s.app.script.push(text(JSON.stringify({ summary: 'Short.', decisions: [], actions: [{ task: 'Send the plan', owner: 'Alex', due: '' }, { task: 'Book the room', owner: '', due: '' }], questions: [] })), text(JSON.stringify({ drafts: [{ group: 0, subject: 'Launch sync: notes', body: 'Hi Dana, the notes.' }] })));
  const up = await s.call('/meetings/upload', { method: 'POST', body: { title: 'Launch sync', consent: true, name: 'a.wav', parts: 1, startedAt: '2026-11-16T11:40:00Z' } });
  assert.equal(up.status, 200);
  const id = (up.json.meeting as { id: number }).id;
  const part = await fetch(`${s.base}/api/meetings/${id}/part?i=0`, { method: 'POST', headers: { authorization: `Bearer ${s.auth.newToken}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(monoWav([[120, 2], [0, 1]])) });
  assert.equal(part.status, 200);
  const m = await until(async () => {
    const x = (await s.call(`/meetings/${id}`)).json.meeting as { status: string; notes?: { drafts?: unknown[] } };
    return x.status === 'done' ? x : undefined;
  }, 8000);
  assert.equal(m.notes?.drafts?.length, 1);
  // To the board: a card on the general board.
  const todo = await s.call(`/meetings/${id}/todos`, { method: 'POST', body: { items: [0], board: true } });
  assert.equal(todo.status, 200);
  const b = boardFor(s.app.planner!);
  assert.ok(b.view(b.general().id)!.cards.some((c) => c.title === 'Send the plan'), 'a card on the board');
  // Send: an approval card; nothing goes out before Allow.
  const ask = await s.call(`/meetings/${id}/drafts/0`, { method: 'POST', body: { action: 'send' } });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.approvalId);
  assert.equal(sent.length, 0);
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => sent.length === 1);
  assert.match(String(sent[0].to), /dana@acme\.test/);
});

test('no mailbox: Send is not offered, nothing is asked, the draft stays (W1 reply, W4 agenda and follow-up, W6 email, the tools)', async (t) => {
  const thread = (o: Record<string, unknown>) => ({ account: 'alex@example.com', threadId: 't', latestId: 'm1', from: 'Sam <sam@example.org>', to: 'alex@example.com', cc: '', subject: 'Lunch?', date: '2026-11-29T10:00:00Z', snippet: 'Lunch on Friday?', unread: true, count: 1, fromMe: false, headers: {}, ...o });
  const s = await routeServer(t, {
    now: new Date('2026-12-04T12:00:00Z'),
    setup: (app) => {
      app.settings.update({ ownerName: 'Alex' } as never);
      setWorkDeps(app, {
        readThreads: async () => ({ threads: [thread({}), thread({ threadId: 't2', latestId: 'q1', from: 'kim@example.org', to: 'help@widget.example.com', subject: 'Password', snippet: 'How do I reset my password?' })], me: ['alex@example.com'], problems: [] }),
        readMessage: async () => 'Lunch on Friday?',
        model: async (_s, u) => (/Agenda|meeting/i.test(u) ? '{"goal":"Agree the date","items":[{"topic":"Date","minutes":10}],"questions":[],"prep":[]}' : 'Friday works. Cheers, Alex'),
      });
      setAgendaEvents(app, async () => [{ id: 'ev1', title: 'Launch sync', start: '2026-12-05T10:00:00Z', attendees: ['sam@example.org'] }]);
    },
  });
  const pending = () => s.app.approvals.pendingFor(String(s.app.store.listConversations().find((c) => c.title === 'Work desk')?.id ?? '')).length;
  // W1: the page knows (no Send), and a send anyway answers the plain line with no card.
  const run = await s.call('/desk/inbox/run', { method: 'POST', body: {} });
  const id = (run.json.drafts as { id: number }[])[0].id;
  assert.equal((await s.call('/desk/inbox')).json.canSend, false);
  const r1 = await s.call(`/desk/inbox/drafts/${id}/send`, { method: 'POST', body: {} });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.noMailbox, true);
  assert.equal(r1.json.approvalId, undefined);
  assert.equal(pending(), 0, 'no approval card');
  assert.equal(((await s.call('/desk/inbox')).json.drafts as { id: number; status: string }[]).find((d) => d.id === id)?.status, 'ready', 'the draft stays');
  // W4 agenda email.
  const ag = await s.call('/desk/agenda', { method: 'POST', body: { eventId: 'ev1' } });
  assert.equal(ag.status, 201);
  assert.equal((await s.call('/desk/agenda')).json.canSend, false);
  const r2 = await s.call(`/desk/agenda/${(ag.json.agenda as { id: number }).id}/email`, { method: 'POST', body: {} });
  assert.equal(r2.json.noMailbox, true);
  assert.equal(pending(), 0);
  // W6: an email question; Send answers the plain line and the drafted answer stays.
  const pid = s.app.planner!.projectId('Widget')!;
  s.app.planner!.updateProject(pid, { workspace: 'widget' });
  writeFileSync(join(workspaceDir(workspacesBase(s.app), 'widget'), 'README.md'), '# Widget\nReset your password in Settings, Account.\n');
  assert.equal((await s.call('/desk/support/desks', { method: 'POST', body: { name: 'Widget help', projectId: pid, email: 'help@widget.example.com' } })).status, 201);
  await s.call('/desk/support/mail', { method: 'POST', body: {} });
  const sup = await s.call('/desk/support');
  assert.equal(sup.json.canSend, false);
  const tk = (sup.json.tickets as { id: number; channel: string; status: string }[]).find((x) => x.channel === 'email')!;
  const r3 = await s.call(`/desk/support/tickets/${tk.id}/reply`, { method: 'POST', body: { text: 'Settings, Account.' } });
  assert.equal(r3.json.noMailbox, true);
  assert.equal(supportFor(s.app).ticket(tk.id).status, tk.status, 'the ticket is unchanged');
  assert.equal(pending(), 0);
  // The ask-first tools return the plain line instead of a card.
  const tools = createWorkDeskTools(() => s.app);
  const signal = AbortSignal.timeout(5000);
  assert.deepEqual(await tools.find((x) => x.spec.name === 'desk_reply_send')!.prepare!({ id }, { signal }), { refuse: NO_MAILBOX });
  assert.deepEqual(await tools.find((x) => x.spec.name === 'support_reply')!.prepare!({ id: tk.id }, { signal }), { refuse: NO_MAILBOX });
  assert.match(NO_MAILBOX, /Connect a mailbox to send this: Settings → Email and calendar/);
  // With a mailbox the same send is a card again.
  fakeMail(s.app);
  assert.equal((await s.call('/desk/inbox')).json.canSend, true);
  assert.deepEqual(await tools.find((x) => x.spec.name === 'desk_reply_send')!.prepare!({ id }, { signal }), {});
  const card = (await s.call(`/desk/inbox/drafts/${id}/send`, { method: 'POST', body: {} })).json.approvalId;
  assert.ok(card);
  await s.call(`/approvals/${card}`, { method: 'POST', body: { approved: false } });
});

test('W4 meetings with no mailbox: canSend is false and Send answers the plain line, no card', async (t) => {
  const s = await routeServer(t, {
    now: new Date('2026-11-16T12:00:00Z'),
    setup: (app) => {
      app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', voice: { stt: 'local', tts: 'local' } } as never);
      (app as { voice?: unknown }).voice = { available: { stt: true, tts: true }, transcribe: async () => 'Words.' };
      app.meetings = new Meetings(app, app.store.db, { events: async () => [{ id: 'e1', title: 'Launch sync', start: '2026-11-16T11:30:00Z', end: '2026-11-16T13:00:00Z', allDay: false, attendees: ['dana@acme.test'], account: 'Home' }] });
    },
  });
  t.after(() => s.app.meetings?.close());
  s.app.script.push(text(JSON.stringify({ summary: 'Short.', decisions: [], actions: [], questions: [] })), text(JSON.stringify({ drafts: [{ group: 0, subject: 'Launch sync: notes', body: 'Hi Dana, the notes.' }] })));
  const up = await s.call('/meetings/upload', { method: 'POST', body: { title: 'Launch sync', consent: true, name: 'a.wav', parts: 1, startedAt: '2026-11-16T11:40:00Z' } });
  const id = (up.json.meeting as { id: number }).id;
  await fetch(`${s.base}/api/meetings/${id}/part?i=0`, { method: 'POST', headers: { authorization: `Bearer ${s.auth.newToken}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(monoWav([[120, 2], [0, 1]])) });
  await until(async () => ((await s.call(`/meetings/${id}`)).json.meeting as { status: string }).status === 'done', 8000);
  assert.equal((await s.call(`/meetings/${id}`)).json.canSend, false);
  const r = await s.call(`/meetings/${id}/drafts/0`, { method: 'POST', body: { action: 'send' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.noMailbox, true);
  assert.equal(r.json.approvalId, undefined);
  const m = (await s.call(`/meetings/${id}`)).json.meeting as { notes: { drafts: { status: string }[] } };
  assert.equal(m.notes.drafts[0].status, 'waiting', 'the draft stays');
});

test('Gmail as the default mailbox: Meeting notes Send and the desk sends go out through gmail_send after Allow', async (t) => {
  const s = await routeServer(t, {
    now: new Date('2026-11-16T12:00:00Z'),
    setup: (app) => {
      app.settings.update({ ownerName: 'Alex', providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', voice: { stt: 'local', tts: 'local' } } as never);
      (app as { voice?: unknown }).voice = { available: { stt: true, tts: true }, transcribe: async () => 'Words.' };
      app.meetings = new Meetings(app, app.store.db, { events: async () => [{ id: 'e1', title: 'Launch sync', start: '2026-11-16T11:30:00Z', end: '2026-11-16T13:00:00Z', allDay: false, attendees: ['dana@acme.test'], account: 'Gmail' }] });
      setWorkDeps(app, {
        readThreads: async () => ({ threads: [{ account: 'alex@gmail.example', threadId: 't', latestId: 'm1', from: 'Sam <sam@example.org>', to: 'alex@gmail.example', cc: '', subject: 'Lunch?', date: '2026-11-15T10:00:00Z', snippet: 'Lunch on Friday?', unread: true, count: 1, fromMe: false, headers: {} }], me: ['alex@gmail.example'], problems: [] }),
        readMessage: async () => 'Lunch on Friday?',
        model: async () => 'Friday works. Cheers, Alex',
      });
    },
  });
  t.after(() => s.app.meetings?.close());
  // A Gmail-only owner: the default mailbox is Google (no own connection), mail_send is off and the
  // Gmail tools send. Fakes only.
  (s.app as { mailAccounts?: unknown }).mailAccounts = {
    list: () => [{ id: 'g1', kind: 'google', address: 'alex@gmail.example' }],
    default: () => ({ id: 'g1', kind: 'google', address: 'alex@gmail.example' }),
    provider: () => {
      throw new Error('That account is handled by Gmail.');
    },
  };
  const gmail: Record<string, unknown>[] = [];
  s.app.tools.add({ spec: { name: 'mail_send', description: 'fake', parameters: { type: 'object', properties: {} } }, defaultPermission: 'ask', isAvailable: () => false, run: async () => { throw new Error('mail_send is off'); } } as unknown as Tool);
  s.app.tools.add({ spec: { name: 'gmail_send', description: 'fake', parameters: { type: 'object', properties: {} } }, defaultPermission: 'ask', isAvailable: () => true, run: async (a: Record<string, unknown>) => (gmail.push(a), 'Sent.') } as unknown as Tool);
  // Meeting notes: Send is offered, is a card, and Allow sends through Gmail.
  s.app.script.push(text(JSON.stringify({ summary: 'Short.', decisions: [], actions: [], questions: [] })), text(JSON.stringify({ drafts: [{ group: 0, subject: 'Launch sync: notes', body: 'Hi Dana, the notes.' }] })));
  const up = await s.call('/meetings/upload', { method: 'POST', body: { title: 'Launch sync', consent: true, name: 'a.wav', parts: 1, startedAt: '2026-11-16T11:40:00Z' } });
  const id = (up.json.meeting as { id: number }).id;
  await fetch(`${s.base}/api/meetings/${id}/part?i=0`, { method: 'POST', headers: { authorization: `Bearer ${s.auth.newToken}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(monoWav([[120, 2], [0, 1]])) });
  await until(async () => ((await s.call(`/meetings/${id}`)).json.meeting as { status: string }).status === 'done', 8000);
  assert.equal((await s.call(`/meetings/${id}`)).json.canSend, true);
  const ask = await s.call(`/meetings/${id}/drafts/0`, { method: 'POST', body: { action: 'send' } });
  assert.ok(ask.json.approvalId, 'an approval card');
  assert.equal(gmail.length, 0);
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => gmail.length === 1);
  assert.match(String(gmail[0].to), /dana@acme\.test/);
  const m = await until(async () => {
    const x = (await s.call(`/meetings/${id}`)).json.meeting as { notes: { drafts: { status: string }[] } };
    return x.notes.drafts[0].status === 'sent' ? x : undefined;
  });
  assert.equal(m.notes.drafts[0].status, 'sent', 'Allow ends in sent, not a failure');
  // The desk: a reply draft goes out through Gmail too (no account argument: one Gmail).
  const run = await s.call('/desk/inbox/run', { method: 'POST', body: {} });
  const did = (run.json.drafts as { id: number }[])[0].id;
  assert.equal((await s.call('/desk/inbox')).json.canSend, true);
  const ask2 = await s.call(`/desk/inbox/drafts/${did}/send`, { method: 'POST', body: {} });
  await s.call(`/approvals/${ask2.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => gmail.length === 2);
  assert.equal(gmail[1].to, 'sam@example.org');
  assert.equal('account' in gmail[1], false);
  await until(async () => ((await s.call('/desk/inbox')).json.drafts as unknown[]).length === 0);
});

test('chat tools: the reads run on their own, everything that goes out asks; none for a member', () => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T12:00:00Z') });
  try {
    const tools = createWorkDeskTools(() => app);
    assert.deepEqual(tools.map((x) => x.spec.name).sort(), [...WORK_DESK_TOOLS].sort());
    const ask = tools.filter((x) => x.defaultPermission === 'ask').map((x) => x.spec.name).sort();
    assert.deepEqual(ask, ['desk_reply_send', 'desk_unsubscribe', 'social_post_now', 'support_reply']);
    for (const x of tools) assert.equal(x.isAvailable?.(), true, x.spec.name);
    const member = createWorkDeskTools(() => ({ ...app, member: {} }) as never);
    for (const x of member) assert.equal(x.isAvailable?.(), false, `${x.spec.name} hidden for a member`);
  } finally {
    app.store.close();
    cleanup();
  }
});

// ---------------------------------------------------------------- the Discord support hook

const TOKEN = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GabcDE', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('.');

test('discord: a question in a support channel is answered from the docs (no chat turn); other channels go on as before', async (t) => {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-04T12:00:00Z') });
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    const path = req.url ?? '';
    sent.push({ path, body });
    const result = path === '/users/@me' ? { id: '900', username: 'Sara', bot: true } : path.endsWith('/messages') ? { id: '77' } : {};
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', discord: { enabled: true, allowServers: true, ownerUserId: '100' } } as never);
  app.vault.set(DISCORD_VAULT, TOKEN);
  const bridge = new DiscordBridge(app, { api: url, connect: () => ({ send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) as GatewaySocket });
  await bridge.restart();
  t.after(() => {
    bridge.stop();
    server.close();
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Widget')!;
  app.planner!.updateProject(pid, { workspace: 'widget' });
  writeFileSync(join(workspaceDir(workspacesBase(app), 'widget'), 'README.md'), '# Reset password\nOpen Settings, then Account, then Reset password.\n');
  setWorkDeps(app, { model: async () => 'Open Settings, then Account, then Reset password.' });
  supportFor(app).save({ name: 'Widget help', projectId: pid, discord: '555555555555' });
  const bob = { id: '7', username: 'bob', global_name: 'Bob' };
  await bridge.handleMessage({ id: '42', channel_id: '555555555555', guild_id: 'g', author: bob, content: 'How do I reset my password?' } as never);
  const out = sent.filter((x) => x.path === '/channels/555555555555/messages');
  assert.equal(out.length, 1);
  assert.match(String(out[0].body.content), /Reset password[\s\S]*AI answer from the Widget help docs/);
  assert.deepEqual((out[0].body.message_reference as { message_id: string }).message_id, '42');
  assert.equal(app.requests.length, 0, 'no chat turn: answers come from the docs only');
  // The owner's own line in that channel is not a support question.
  await bridge.handleMessage({ id: '43', channel_id: '555555555555', guild_id: 'g', author: { id: '100', username: 'alex', global_name: 'Alex' }, content: 'hello team' } as never);
  assert.equal(sent.filter((x) => x.path === '/channels/555555555555/messages').length, 1);
  // Another channel without a mention: ignored as before.
  await bridge.handleMessage({ id: '44', channel_id: '200', guild_id: 'g', author: bob, content: 'hello all' } as never);
  assert.equal(sent.filter((x) => x.path === '/channels/200/messages').length, 0);
  // postToChannel (approved social posts and support answers) gives the message's link.
  const r = await bridge.postToChannel('555555555555', 'Raid night!');
  assert.match(String(r.url), /\/555555555555\/77$/);
});
