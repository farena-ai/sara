// T207 item 23 (docs/CREATING.md "Thinking"): mind maps: ideas and links, placed so hers don't pile up,
// read as an outline from the main idea, and turned into Planner to-dos, a goal or a board.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardFor } from '../src/board.ts';
import { thinkingFor, THINK } from '../src/creating/thinking.ts';
import { createCreatingTools } from '../src/creating/tools.ts';
import { LongGoals } from '../src/long-goals.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

function withApp(t: { after: (fn: () => void) => void }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-02T10:00:00Z') });
  app.longGoals = new LongGoals(app);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

test('T207e thinking: a board starts with its main idea; new ideas near another are linked and placed around it', (t) => {
  const app = withApp(t);
  const s = thinkingFor(app);
  const { board, nodes } = s.create('Garden', 'Grow vegetables');
  assert.equal(nodes[0].text, 'Grow vegetables');
  const soil = s.addNode(board.id, { text: 'Soil', near: nodes[0].id });
  const light = s.addNode(board.id, { text: 'Light', near: nodes[0].id });
  const compost = s.addNode(board.id, { text: 'Compost', near: soil.id }, 'sara');
  const v = s.view(board.id);
  assert.equal(v.links.length, 3);
  assert.notDeepEqual([soil.x, soil.y], [light.x, light.y], 'not on top of each other');
  assert.ok(soil.x >= 0 && soil.x <= THINK.size && soil.y >= 0 && soil.y <= THINK.size);
  assert.equal(compost.by, 'sara');
  // Linking twice changes the label, not the count; a link to itself or another board is refused.
  s.link(board.id, soil.id, light.id, 'needs');
  s.link(board.id, light.id, soil.id, 'both need water');
  assert.equal(s.view(board.id).links.filter((l) => l.label).length, 1);
  assert.throws(() => s.link(board.id, soil.id, soil.id), /two different/);
  const other = s.create('Other');
  assert.throws(() => s.link(board.id, soil.id, other.nodes[0].id), /Both ideas/);
  // Moves stay on the board; text is required.
  assert.equal(s.updateNode(soil.id, { x: -50, y: 99999 }).y, THINK.size);
  assert.throws(() => s.updateNode(soil.id, { text: '  ' }), /Write the idea/);
  // The outline: the main idea first, then outwards.
  const order = s.ordered(board.id).order.map((n) => n.text);
  assert.equal(order[0], 'Grow vegetables');
  assert.deepEqual(order.slice(1, 3).sort(), ['Light', 'Soil']);
  assert.equal(order[3], 'Compost');
  assert.match(s.text(board.id), /link: Soil → Light \(both need water\)/);
  s.removeNode(soil.id);
  assert.equal(s.view(board.id).links.some((l) => l.from === soil.id || l.to === soil.id), false, 'its links go with it');
});

test('T207e thinking: Turn into makes Planner to-dos, a goal with milestones, or a board of cards', (t) => {
  const app = withApp(t);
  const s = thinkingFor(app);
  const { board, nodes } = s.create('Launch the shop');
  for (const text of ['Pick a name', 'Make the logo', 'Open the account']) s.addNode(board.id, { text, near: nodes[0].id });
  const plan = s.turnInto(board.id, 'plan');
  assert.equal(plan.made, 3);
  assert.deepEqual(app.planner!.tasks().map((x) => x.title).sort(), ['Make the logo', 'Open the account', 'Pick a name']);
  const goal = s.turnInto(board.id, 'goal');
  const g = app.longGoals!.get(goal.id!)!;
  assert.equal(g.title, 'Launch the shop');
  assert.deepEqual(g.milestones.map((m) => m.text).sort(), ['Make the logo', 'Open the account', 'Pick a name']);
  const b = s.turnInto(board.id, 'board');
  const view = boardFor(app.planner!).view(b.id!)!;
  assert.equal(view.board.name, 'Launch the shop');
  assert.equal(view.cards.length, 3);
  assert.throws(() => s.turnInto(board.id, 'poem'), /plan, a goal or a board/);
});

test('T207e thinking (tool): she adds and links ideas by their words; turning it into something asks first', async (t) => {
  const app = withApp(t);
  const tool = createCreatingTools(() => app).find((x) => x.spec.name === 'thinking_board')!;
  const sig = { workspaceDir: '', signal: new AbortController().signal } as never;
  const made = await tool.run({ action: 'create', title: 'Trip to Lisbon' }, sig);
  const id = Number(/#(\d+)/.exec(made)![1]);
  assert.match(await tool.run({ action: 'add', board: id, text: 'Food', near: 'Trip to Lisbon' }, sig), /linked to Trip to Lisbon/);
  await tool.run({ action: 'add', board: id, text: 'Pastéis de nata', near: 'food' }, sig);
  assert.match(await tool.run({ action: 'link', board: id, from: 'Pastéis', to: 'Trip to Lisbon', label: 'must' }, sig), /Linked/);
  await assert.rejects(tool.run({ action: 'add', board: id, text: 'x', near: 'nothing like it' }, sig), /No idea/);
  assert.equal(tool.asksFirst!({ action: 'turn_into', board: id, into: 'plan' }), true);
  assert.equal(tool.asksFirst!({ action: 'add' }), false);
  assert.equal(thinkingFor(app).view(id).nodes.filter((n) => n.by === 'sara').length, 3);
});

test('T207e thinking (routes): boards, ideas, links and turn into from the page; a member keeps their own', async (t) => {
  const srv = await routeServer(t);
  const b = await srv.call('/thinking', { method: 'POST', body: { title: 'Ideas' } });
  const id = (b.json.board as { id: number }).id;
  const root = (b.json.nodes as { id: number }[])[0].id;
  const n = await srv.call(`/thinking/${id}/nodes`, { method: 'POST', body: { text: 'One', near: root } });
  const nid = (n.json.node as { id: number }).id;
  assert.equal((await srv.call(`/thinking/nodes/${nid}`, { method: 'PATCH', body: { x: 100, y: 120, color: 'teal' } })).json.node && true, true);
  const v = await srv.call(`/thinking/${id}`);
  assert.equal((v.json.nodes as { color: string }[]).find((x) => x.color === 'teal') !== undefined, true);
  assert.equal((v.json.links as unknown[]).length, 1);
  const turned = await srv.call(`/thinking/${id}/turn`, { method: 'POST', body: { into: 'plan' } });
  assert.equal(turned.json.made, 1);
  assert.equal((await srv.call(`/thinking/${id}`, { method: 'DELETE' })).json.ok, true);
  assert.equal((await srv.call(`/thinking/${id}`)).status, 404);
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/thinking', { method: 'POST', body: { title: 'Mine' } })).status, 200);
});
