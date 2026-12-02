// T207 item 25: two-way to-do sync with Todoist, Notion, Obsidian and Linear. Fake local servers
// (test/t207f-fakes.ts) and a temp vault folder; never the real services.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { boardFor } from '../src/board.ts';
import { notionId, notionShape, parseTaskLine, taskLine } from '../src/todo-sync-services.ts';
import { planLine, setTodoSyncTransport, TodoSync, todoSyncFor, todoSyncTick } from '../src/todo-sync.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';
import { fakeLinear, fakeNotion, fakeTodoist, NOTION_DB } from './t207f-fakes.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-02T10:00:00Z') };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ timeZone: 'UTC' });
  const sync = todoSyncFor(app)!;
  t.after(() => {
    setTodoSyncTransport();
    app.store.close();
    cleanup();
  });
  const tick = (min: number) => (clock.now = new Date(clock.now.getTime() + min * 60_000));
  return { app, dir, clock, sync, tick, iso: () => clock.now.toISOString() };
}
const project = (app: TestApp, name: string) => app.planner!.tasks({ status: 'all', projectId: app.planner!.projects(true).find((p) => p.name === name)?.id ?? -1 });

// ---------------------------------------------------------------- Todoist

test('T207f Todoist: a wrong key is refused, the key goes to the vault only, and the preview writes nothing anywhere', async (t) => {
  const { app, sync, iso } = setup(t);
  const td = await fakeTodoist(t, { token: 'tok-good', clock: iso, tasks: [{ content: 'Buy milk', due: { date: '2026-12-05' }, priority: 4 }, { content: 'Call the plumber' }, { content: 'Water plants' }] });
  setTodoSyncTransport({ bases: { todoist: td.base } });
  await assert.rejects(sync.configure('todoist', { key: 'tok-bad' }), /refused the key/);
  assert.equal(sync.connected('todoist'), false, 'a refused key is not saved');
  const v = await sync.configure('todoist', { key: 'tok-good' });
  assert.equal(v.connected, true);
  assert.equal(v.account, 'Todoist');
  assert.equal(app.vault.get('todo-sync:todoist'), 'tok-good');
  const dbText = JSON.stringify(app.store.db.prepare('SELECT * FROM todo_sync_services').all());
  assert.ok(!dbText.includes('tok-good'), 'the key is never in the database');
  // A local to-do in the Todoist project, and one with the same title as a Todoist task.
  app.planner!.addTask({ title: 'Book flights', project: 'Todoist' });
  app.planner!.addTask({ title: 'water plants', project: 'Todoist' });
  const before = app.planner!.tasks({ status: 'all' }).length;
  const plan = await sync.preview('todoist');
  assert.deepEqual(plan.bringIn.sort(), ['Buy milk', 'Call the plumber']);
  assert.deepEqual(plan.sendOut, ['Book flights']);
  assert.deepEqual(plan.link, ['water plants']);
  assert.equal(td.writes, 0, 'the preview wrote nothing to Todoist');
  assert.equal(app.planner!.tasks({ status: 'all' }).length, before, 'and nothing to the Planner');
  assert.equal(sync.links('todoist').length, 0);
  assert.match(planLine('todoist', plan, true), /2 to-dos to bring in from Todoist; 1 to-do to send to Todoist; 1 pair to link/);
  // Not OK'd yet: no sync and the tick does nothing.
  await assert.rejects(sync.syncNow('todoist'), /preview and press OK/);
  assert.equal(await sync.due(new Date('2026-12-03T00:00:00Z')), 0);
});

test('T207f Todoist: after the OK it syncs both ways, follows changes, closes, and a conflict keeps the loser in the history', async (t) => {
  const { app, sync, iso, tick, clock } = setup(t);
  const td = await fakeTodoist(t, { token: 'tok', clock: iso, tasks: [{ id: 't1', content: 'Buy milk', due: { date: '2026-12-05' }, priority: 4 }, { id: 't2', content: 'Call the plumber', description: 'ask about the sink' }] });
  setTodoSyncTransport({ bases: { todoist: td.base } });
  await sync.configure('todoist', { key: 'tok' });
  const mine = app.planner!.addTask({ title: 'Book flights', project: 'Todoist', dueAt: '2026-12-10T15:30:00.000Z', priority: 'high' });
  const r = await sync.start('todoist');
  assert.equal(r.bringIn.length, 2);
  assert.equal(r.sendOut.length, 1);
  const here = project(app, 'Todoist');
  const milk = here.find((x) => x.title === 'Buy milk')!;
  assert.equal(milk.priority, 'high', 'Todoist p1 (4) is high');
  assert.equal(milk.dueAt, '2026-12-05T09:00:00.000Z', 'a day comes in at 9:00 in her time zone');
  assert.equal(here.find((x) => x.title === 'Call the plumber')!.notes, 'ask about the sink');
  const sent = [...td.tasks.values()].find((x) => x.content === 'Book flights')!;
  assert.equal(sent.priority, 4);
  assert.equal(sent.due?.date, '2026-12-10T15:30:00.000Z', 'a to-do with a time goes out with its time');
  assert.equal(sync.links('todoist').length, 3);
  // The history says it came from Todoist.
  assert.equal(boardFor(app.planner!).activity(milk.id)[0].who, 'sync:todoist');
  // Nothing changed: a second sync writes nothing.
  const w = td.writes;
  const again = await sync.syncNow('todoist');
  assert.equal(td.writes, w);
  assert.match(planLine('todoist', again, false), /nothing to change/);
  // A change there comes here; a change here goes there.
  tick(1);
  td.tasks.get('t2')!.content = 'Call the plumber today';
  td.tasks.get('t2')!.updated_at = iso();
  app.planner!.updateTask(mine.id, { status: 'done' });
  const r2 = await sync.syncNow('todoist');
  assert.deepEqual(r2.updateHere, ['Call the plumber today']);
  assert.deepEqual(r2.updateThere, ['Book flights']);
  assert.equal(app.planner!.task(here.find((x) => x.title === 'Call the plumber')!.id)!.title, 'Call the plumber today');
  assert.equal(sent.checked, true, 'done here closes it in Todoist');
  // Done in Todoist (it leaves the list): the single look-up finds it closed and it is done here too.
  tick(1);
  td.tasks.get('t1')!.checked = true;
  td.tasks.get('t1')!.updated_at = iso();
  await sync.syncNow('todoist');
  assert.equal(app.planner!.task(milk.id)!.status, 'done');
  assert.ok(td.requests.includes('GET /api/v1/tasks/t1'));
  // Both sides changed: the newest wins, the other version is kept in the to-do's history.
  const plumber = here.find((x) => x.title === 'Call the plumber')!;
  tick(1);
  app.planner!.updateTask(plumber.id, { title: 'Plumber: older local edit' });
  tick(2);
  td.tasks.get('t2')!.content = 'Plumber: newer Todoist edit';
  td.tasks.get('t2')!.updated_at = iso();
  const r3 = await sync.syncNow('todoist');
  assert.deepEqual(r3.conflicts, ['Plumber: older local edit']);
  assert.equal(app.planner!.task(plumber.id)!.title, 'Plumber: newer Todoist edit');
  const hist = boardFor(app.planner!).activity(plumber.id).filter((a) => a.what === 'synced');
  assert.equal(hist.length, 1);
  assert.deepEqual((hist[0].detail.kept as { title: string }).title, 'Plumber: older local edit');
  assert.equal(hist[0].detail.keptFrom, 'here');
  // The other way round: here is newer, Todoist's version goes to the history.
  tick(1);
  td.tasks.get('t2')!.content = 'Plumber: older Todoist edit';
  td.tasks.get('t2')!.updated_at = iso();
  tick(2);
  app.planner!.updateTask(plumber.id, { title: 'Plumber: newest local edit' });
  await sync.syncNow('todoist');
  assert.equal(td.tasks.get('t2')!.content, 'Plumber: newest local edit');
  assert.equal((boardFor(app.planner!).activity(plumber.id).filter((a) => a.what === 'synced').at(-1)!.detail.kept as { title: string }).title, 'Plumber: older Todoist edit');
  // Deleted in Todoist: the pair is no longer linked, the to-do here stays.
  td.tasks.get('t2')!.is_deleted = true;
  const r4 = await sync.syncNow('todoist');
  assert.deepEqual(r4.unlink, ['Plumber: newest local edit']);
  assert.ok(app.planner!.task(plumber.id), 'still here');
  // Deleted here: Todoist keeps its task.
  const fresh = app.planner!.addTask({ title: 'New one', project: 'Todoist' });
  await sync.syncNow('todoist');
  const freshThere = [...td.tasks.values()].find((x) => x.content === 'New one')!;
  app.planner!.deleteTask(fresh.id);
  await sync.syncNow('todoist');
  assert.equal(freshThere.is_deleted, false);
  assert.equal(sync.view('todoist').last?.unlinked, 1);
  void clock;
});

test('T207f the tick syncs at the chosen interval; Stop syncing leaves both sides as they are and asks for a preview again', async (t) => {
  const { app, sync, iso, clock } = setup(t);
  const td = await fakeTodoist(t, { token: 'tok', clock: iso, tasks: [{ id: 't1', content: 'One' }] });
  setTodoSyncTransport({ bases: { todoist: td.base } });
  await sync.configure('todoist', { key: 'tok', everyMin: 30 });
  await assert.rejects(sync.configure('todoist', { everyMin: 7 }), /every 5, 10, 30, 60/);
  await sync.start('todoist');
  const runs = () => td.requests.filter((r) => r.startsWith('GET /api/v1/tasks?')).length;
  const n = runs();
  await todoSyncTick(app, new Date(clock.now.getTime() + 10 * 60_000));
  assert.equal(runs(), n, 'not due yet after 10 minutes');
  await todoSyncTick(app, new Date(clock.now.getTime() + 31 * 60_000));
  assert.equal(runs(), n + 1, 'due after 30 minutes');
  const taskCount = app.planner!.tasks({ status: 'all' }).length;
  sync.stop('todoist');
  td.add({ content: 'Added after stop' });
  await todoSyncTick(app, new Date(clock.now.getTime() + 300 * 60_000));
  assert.equal(runs(), n + 1, 'stopped: nothing read');
  assert.equal(app.planner!.tasks({ status: 'all' }).length, taskCount, 'nothing changed here');
  assert.equal(td.tasks.size, 2, 'nothing changed there');
  assert.equal(sync.view('todoist').connected, true, 'the key stays');
  await assert.rejects(sync.syncNow('todoist'), /preview/);
  // Forget: the key leaves the vault; both sides still stay.
  sync.forget('todoist');
  assert.equal(app.vault.get('todo-sync:todoist'), undefined);
  assert.equal(sync.links('todoist').length, 0);
  assert.equal(app.planner!.tasks({ status: 'all' }).length, taskCount);
});

test('T207f a tick with nothing set up does nothing at all (no tables, no network)', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-02T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  assert.equal(todoSyncTick(app, new Date()), undefined);
});

// ---------------------------------------------------------------- Notion

test('T207f Notion: finds the columns, previews, syncs both ways through the data source (Notion-Version 2025-09-03)', async (t) => {
  const { app, sync, iso, tick } = setup(t);
  const no = await fakeNotion(t, { token: 'secret_x', clock: iso, pages: [{ id: 'pg1', title: 'Renew passport', due: '2026-12-20', notes: 'photos first' }, { id: 'pg2', title: 'Old thing', done: true }, { id: 'pg3', title: 'Fix the gate' }] });
  setTodoSyncTransport({ bases: { notion: no.base } });
  assert.equal(notionId(`https://www.notion.so/alex/Home-${NOTION_DB}?v=abc`), '01234567-89ab-cdef-0123-456789abcdef');
  await assert.rejects(sync.configure('notion', { key: 'secret_x', target: 'not a link' }), /link of the Notion database/);
  await assert.rejects(sync.configure('notion', { key: 'secret_x', target: 'ffffffffffffffffffffffffffffffff' }), /Share it with your integration/);
  const v = await sync.configure('notion', { key: 'secret_x', target: `https://www.notion.so/${NOTION_DB}` });
  assert.equal(v.account, 'Home tasks');
  app.planner!.addTask({ title: 'Write to the bank', project: 'Notion', notes: 'about the card' });
  const plan = await sync.preview('notion');
  assert.deepEqual(plan.bringIn.sort(), ['Fix the gate', 'Renew passport'], 'done pages are not brought in');
  assert.deepEqual(plan.sendOut, ['Write to the bank']);
  assert.equal(no.writes, 0);
  await sync.start('notion');
  const passport = project(app, 'Notion').find((x) => x.title === 'Renew passport')!;
  assert.equal(passport.notes, 'photos first');
  assert.equal(passport.dueAt, '2026-12-20T09:00:00.000Z');
  const bank = [...no.pages.values()].find((p) => p.title === 'Write to the bank')!;
  assert.equal(bank.notes, 'about the card');
  // Ticked in Notion → done here; a new due date here → Notion.
  tick(1);
  no.pages.get('pg1')!.done = true;
  no.pages.get('pg1')!.last_edited_time = iso();
  app.planner!.updateTask(project(app, 'Notion').find((x) => x.title === 'Write to the bank')!.id, { dueAt: '2026-12-11T09:00:00.000Z' });
  const r = await sync.syncNow('notion');
  assert.equal(app.planner!.task(passport.id)!.status, 'done');
  assert.equal(bank.due, '2026-12-11');
  assert.equal(r.updateHere.length + r.updateThere.length, 2);
  // In the trash in Notion: no longer linked, the to-do stays.
  no.pages.get('pg3')!.in_trash = true;
  const r2 = await sync.syncNow('notion');
  assert.deepEqual(r2.unlink, ['Fix the gate']);
});

test('T207f Notion: a status column works as done, and a database without a title is refused', () => {
  const s = notionShape('ds', 'Tasks', {
    Task: { type: 'title' },
    Status: { type: 'status', status: { options: [{ id: 'a', name: 'Not started' }, { id: 'b', name: 'In progress' }, { id: 'c', name: 'Done' }], groups: [{ name: 'To-do', option_ids: ['a'] }, { name: 'In progress', option_ids: ['b'] }, { name: 'Complete', option_ids: ['c'] }] } },
    When: { type: 'date' },
  });
  assert.deepEqual(s.done, { prop: 'Status', kind: 'status', doneName: 'Done', openName: 'Not started' });
  assert.equal(s.due, 'When');
  assert.equal(s.notes, undefined);
  assert.throws(() => notionShape('ds', 'x', { Done: { type: 'checkbox' } }), /no title column/);
});

// ---------------------------------------------------------------- Obsidian

test('T207f Obsidian: reads "- [ ]" lines, the preview leaves the files alone, then lines are tagged, synced both ways and new to-dos go to the inbox note', async (t) => {
  const { app, sync, dir, tick } = setup(t);
  const vault = join(dir, 'MyVault');
  mkdirSync(join(vault, 'Projects'), { recursive: true });
  mkdirSync(join(vault, '.obsidian'), { recursive: true });
  const home = join(vault, 'Home.md');
  const homeText = '# Home\n\n- [ ] Fix the fence 📅 2026-12-07 ⏫\n- [x] Paint the door ✅ 2026-11-30\n* [ ] Order logs\nNot a task\n';
  writeFileSync(home, homeText);
  writeFileSync(join(vault, 'Projects', 'Work.md'), '  - [ ] Send the report #work\n');
  writeFileSync(join(vault, '.obsidian', 'x.md'), '- [ ] hidden settings note\n');
  await assert.rejects(sync.configure('obsidian', { target: 'relative/path' }), /full path/);
  await assert.rejects(sync.configure('obsidian', { target: join(dir, 'nope') }), /doesn’t exist/);
  await assert.rejects(sync.configure('obsidian', { target: vault, file: '../outside.md' }), /inside the vault/);
  const v = await sync.configure('obsidian', { target: vault, file: 'Inbox/From Noetrel.md' });
  assert.equal(v.connected, true);
  assert.equal(v.account, '2 notes');
  app.planner!.addTask({ title: 'Call Mum', project: 'Obsidian', dueAt: '2026-12-04T09:00:00.000Z' });
  const plan = await sync.preview('obsidian');
  assert.deepEqual(plan.bringIn.sort(), ['Fix the fence', 'Order logs', 'Send the report #work']);
  assert.deepEqual(plan.sendOut, ['Call Mum']);
  assert.equal(readFileSync(home, 'utf8'), homeText, 'the preview changed no file');
  await sync.start('obsidian');
  const fence = project(app, 'Obsidian').find((x) => x.title === 'Fix the fence')!;
  assert.equal(fence.priority, 'high');
  assert.equal(fence.dueAt, '2026-12-07T09:00:00.000Z');
  const after = readFileSync(home, 'utf8');
  assert.match(after, /^- \[ \] Fix the fence ⏫ 📅 2026-12-07 \^nt-[0-9a-f]{8}$/m, 'the line keeps its markers and gets her tag');
  assert.match(after, /^\* \[ \] Order logs|^- \[ \] Order logs \^nt-/m);
  assert.match(after, /- \[x\] Paint the door ✅ 2026-11-30\n/, 'a done line she did not bring in is untouched');
  assert.match(readFileSync(join(vault, 'Projects', 'Work.md'), 'utf8'), /^ {2}- \[ \] Send the report #work \^nt-/, 'indent kept');
  const inbox = readFileSync(join(vault, 'Inbox', 'From Noetrel.md'), 'utf8');
  assert.match(inbox, /^- \[ \] Call Mum 📅 2026-12-04 \^nt-[0-9a-f]{8}\n$/);
  // Ticked in Obsidian → done here (the file's time is the change time).
  tick(5);
  writeFileSync(home, readFileSync(home, 'utf8').replace('- [ ] Fix the fence', '- [x] Fix the fence'));
  await sync.syncNow('obsidian');
  assert.equal(app.planner!.task(fence.id)!.status, 'done');
  // Renamed here → the line is rewritten in place.
  const logs = project(app, 'Obsidian').find((x) => x.title === 'Order logs')!;
  app.planner!.updateTask(logs.id, { title: 'Order firewood' });
  await sync.syncNow('obsidian');
  assert.match(readFileSync(home, 'utf8'), /- \[ \] Order firewood \^nt-/);
  assert.ok(!readFileSync(home, 'utf8').includes('Order logs'));
  // The line deleted in Obsidian: no longer linked, the to-do stays.
  writeFileSync(home, readFileSync(home, 'utf8').replace(/.*Order firewood.*\n/, ''));
  const r = await sync.syncNow('obsidian');
  assert.deepEqual(r.unlink, ['Order firewood']);
  assert.ok(app.planner!.task(logs.id));
});

test('T207f Obsidian task lines: parsed and written in the Tasks plugin format', () => {
  assert.deepEqual(parseTaskLine('\t- [X] Do it 🔽 📅 2027-01-02 ✅ 2027-01-01 ^nt-ab12'), { indent: '\t', done: true, title: 'Do it', due: '2027-01-02', priority: 'low', tag: 'nt-ab12' });
  assert.equal(parseTaskLine('- [] not a task'), null);
  assert.equal(parseTaskLine('- [ ] plain'.replace('plain', 'Plain #tag [[Link]]'))?.title, 'Plain #tag [[Link]]');
  assert.equal(taskLine('  ', { title: 'A\nB', notes: '', done: true, due: '2027-01-02T10:00:00.000Z', priority: 'high' }, 'nt-1', '2027-01-01'), '  - [x] A B ⏫ 📅 2027-01-02 ✅ 2027-01-01 ^nt-1');
});

// ---------------------------------------------------------------- Linear

test('T207f Linear: issues assigned to you come in, new to-dos become issues in the chosen team, done moves the issue to a completed state', async (t) => {
  const { app, sync, iso, tick } = setup(t);
  const li = await fakeLinear(t, { key: 'lin_api_x', clock: iso, issues: [{ id: 'i1', title: 'Fix login bug', priority: 1, dueDate: '2026-12-09', description: 'users on Safari' }, { id: 'i2', title: 'Not mine', assignee: 'someone-else' }, { id: 'i3', title: 'Review PR' }, { id: 'i4', title: 'Write docs' }] });
  setTodoSyncTransport({ bases: { linear: li.base } });
  await assert.rejects(sync.configure('linear', { key: 'lin_bad' }), /refused the key/);
  const v = await sync.configure('linear', { key: 'lin_api_x' });
  assert.equal(v.account, 'Alex');
  assert.deepEqual(await sync.teams(), [{ id: 'team-1', name: 'Engineering' }, { id: 'team-2', name: 'Home' }]);
  await sync.configure('linear', { target: 'team-2' });
  app.planner!.addTask({ title: 'Plan the offsite', project: 'Linear', priority: 'low' });
  const plan = await sync.preview('linear');
  assert.deepEqual(plan.bringIn.sort(), ['Fix login bug', 'Review PR', 'Write docs']);
  assert.equal(li.writes, 0);
  await sync.start('linear');
  const bug = project(app, 'Linear').find((x) => x.title === 'Fix login bug')!;
  assert.equal(bug.priority, 'high');
  assert.equal(bug.notes, 'users on Safari');
  const offsite = [...li.issues.values()].find((i) => i.title === 'Plan the offsite')!;
  assert.equal(offsite.team.id, 'team-2');
  assert.equal(offsite.assignee, 'me-1', 'assigned to you');
  assert.equal(offsite.priority, 4, 'low');
  // Done here → the issue moves to the team's completed state.
  tick(1);
  app.planner!.updateTask(bug.id, { status: 'done' });
  await sync.syncNow('linear');
  assert.equal(li.issues.get('i1')!.state.type, 'completed');
  // Completed issues leave the list; the look-up keeps the pair right. Reopened in Linear → open here.
  tick(1);
  li.setState(li.issues.get('i1')!, 'st-todo');
  li.issues.get('i1')!.updatedAt = iso();
  await sync.syncNow('linear');
  assert.equal(app.planner!.task(bug.id)!.status, 'open');
  // A new title in Linear.
  tick(1);
  li.issues.get('i3')!.title = 'Review PR #42';
  li.issues.get('i3')!.updatedAt = iso();
  await sync.syncNow('linear');
  assert.ok(project(app, 'Linear').some((x) => x.title === 'Review PR #42'));
});

test('T207f changing the place forgets the old pairs and asks for a new preview', async (t) => {
  const { sync, iso } = setup(t);
  const li = await fakeLinear(t, { key: 'k', clock: iso, issues: [{ title: 'A' }] });
  setTodoSyncTransport({ bases: { linear: li.base } });
  await sync.configure('linear', { key: 'k', target: 'team-1' });
  await sync.start('linear');
  assert.equal(sync.links('linear').length, 1);
  await sync.configure('linear', { target: 'team-2' });
  assert.equal(sync.links('linear').length, 0);
  assert.equal(sync.view('linear').approved, false);
});

test('T207f one TodoSync per planner, so two companions sharing a planner never sync twice', (t) => {
  const { app, sync } = setup(t);
  assert.equal(todoSyncFor(app), sync);
  assert.equal(todoSyncFor({ ...app, planner: app.planner }), sync);
  assert.ok(new TodoSync({ planner: app.planner!, vault: app.vault }) instanceof TodoSync);
});
