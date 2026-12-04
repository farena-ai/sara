// T207 B item 6: deploy targets (src/shipping/deploy.ts). The SSH server is a stand-in that records
// every command (the real manager's checks are tested in phase73/ssh-easy); the health check is a
// stand-in GET. Every deploy and rollback waits for the owner's OK on a card.
import assert from 'node:assert/strict';
import test from 'node:test';
import { runTarget } from '../src/shipping/deploy.ts';
import { shipStore } from '../src/shipping/store.ts';
import { createShippingTools } from '../src/shipping/tools.ts';
import { uptimeDeps } from '../src/shipping/uptime.ts';
import { rig, type Rig } from './t207b-rig.ts';

const TARGET = { name: 'web box', server: 'web1', commands: 'cd /srv/shop && git pull\nnpm ci\nsystemctl restart shop', healthUrl: 'https://shop.example.com/health', rollback: 'cd /srv/shop && git checkout HEAD~1 && systemctl restart shop' };

async function finished(s: Rig, id: number) {
  return s.until(() => {
    const x = shipStore(s.app).run(id)!;
    return !['waiting', 'running'].includes(x.status) && x;
  });
}

test('T207b deploy: targets are checked when saved', async (t) => {
  const s = await rig(t);
  const add = (b: Record<string, unknown>) => s.api('POST', `/shipping/project/${s.ws}/targets`, { ...TARGET, ...b });
  assert.equal((await add({ name: '' })).status, 400);
  assert.equal((await add({ server: 'nowhere' })).status, 400);
  assert.equal((await add({ commands: '  \n ' })).status, 400);
  assert.equal((await add({ commands: Array.from({ length: 21 }, (_, i) => `echo ${i}`).join('\n') })).status, 400);
  assert.equal((await add({ healthUrl: 'ftp://shop.example.com' })).status, 400);
  const ok = await add({});
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(ok.json.target.commands, ['cd /srv/shop && git pull', 'npm ci', 'systemctl restart shop']);
  assert.equal(ok.json.targets[0].serverName, 'web box');
  const id = ok.json.target.id;
  const edit = await s.api('PUT', `/shipping/project/${s.ws}/targets/${id}`, { rollback: '' });
  assert.equal(edit.json.target.rollback, null);
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/targets/${id}/rollback`, {})).status, 400, 'no rollback command');
  assert.equal((await s.api('DELETE', `/shipping/project/${s.ws}/targets/${id}`)).json.targets.length, 0);
  assert.equal(s.ssh.commands.length, 0, 'saving runs nothing');
});

test('T207b deploy: a deploy waits for the OK; Deny runs nothing on the server', async (t) => {
  const s = await rig(t);
  const id = (await s.api('POST', `/shipping/project/${s.ws}/targets`, TARGET)).json.target.id;
  const r = await s.api('POST', `/shipping/project/${s.ws}/targets/${id}/deploy`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.approvalId);
  assert.equal(r.json.run.status, 'waiting');
  const card = s.app.approvals.pendingFor(r.json.conversationId);
  assert.equal(card.length, 1);
  s.decide(r.json.conversationId, false);
  assert.equal((await finished(s, r.json.run.id)).status, 'declined');
  assert.equal(s.ssh.commands.length, 0);
});

test('T207b deploy: Allow runs the commands in order, then the health check; the history keeps the output', async (t) => {
  const s = await rig(t);
  const gets: string[] = [];
  uptimeDeps.get = async (url) => {
    gets.push(url);
    return { text: 'ok', url };
  };
  const id = (await s.api('POST', `/shipping/project/${s.ws}/targets`, TARGET)).json.target.id;
  const r = await s.api('POST', `/shipping/project/${s.ws}/targets/${id}/deploy`, {});
  s.decide(r.json.conversationId, true);
  const run = await finished(s, r.json.run.id);
  assert.equal(run.status, 'ok', run.title);
  assert.deepEqual(s.ssh.commands.map((c) => c.command), ['cd /srv/shop && git pull', 'npm ci', 'systemctl restart shop']);
  assert.ok(s.ssh.commands.every((c) => c.server === 'web1'));
  assert.deepEqual(gets, ['https://shop.example.com/health']);
  assert.match(run.output, /\$ npm ci\nran npm ci/);
  assert.match(run.title, /the health check answers/);
  assert.equal(s.pushes.at(-1)?.title, 'Deploy done');
  const view = await s.api('GET', `/shipping/project/${s.ws}`);
  assert.equal(view.json.targets[0].last.status, 'ok');
  assert.equal((await s.api('GET', `/shipping/runs/${run.id}`)).json.run.output, run.output);
});

test('T207b deploy: a failing command stops the deploy; a health check that doesn’t answer fails it; Roll back runs only the rollback', async (t) => {
  const s = await rig(t);
  const t1 = (await s.api('POST', `/shipping/project/${s.ws}/targets`, TARGET)).json.target;
  s.ssh.answers = [{ match: /^npm ci$/, code: 1, stderr: 'npm ERR! missing script' }];
  const failed = await runTarget(s.app, t1.id);
  assert.equal(failed.status, 'failed');
  assert.deepEqual(s.ssh.commands.map((c) => c.command), ['cd /srv/shop && git pull', 'npm ci'], 'stopped at the failure');
  assert.match(failed.output, /npm ERR! missing script\n\(exit 1\)/);
  assert.match(failed.title, /“npm ci” failed/);
  s.ssh.answers = [];
  s.ssh.commands = [];
  uptimeDeps.get = async () => {
    throw Object.assign(new Error('The page answered 502.'), { status: 502 });
  };
  const sick = await runTarget(s.app, t1.id);
  assert.equal(sick.status, 'failed');
  assert.match(sick.title, /health check doesn’t answer/);
  s.ssh.commands = [];
  const r = await s.api('POST', `/shipping/project/${s.ws}/targets/${t1.id}/rollback`, {});
  assert.match(String(s.app.approvals.pendingFor(r.json.conversationId).length), /1/);
  s.decide(r.json.conversationId, true);
  await finished(s, r.json.run.id);
  assert.deepEqual(s.ssh.commands.map((c) => c.command), [TARGET.rollback]);
  assert.equal(shipStore(s.app).run(r.json.run.id)!.kind, 'rollback');
});

test('T207b shipping tools: the ones that act ask first; she deploys by the target’s name', async (t) => {
  const s = await rig(t);
  const tools = createShippingTools(() => s.app);
  const perm = Object.fromEntries(tools.map((x) => [x.spec.name, x.defaultPermission]));
  assert.deepEqual(perm, { ship_status: 'auto', ship_ci_watch: 'ask', ship_check_packages: 'auto', ship_update_packages: 'ask', ship_release_draft: 'auto', ship_release: 'ask', ship_deploy: 'ask', ship_watch_url: 'ask', /* T212 B */ ship_ci_rerun: 'ask', ship_watch_pr: 'auto', ship_security_check: 'auto' });
  assert.ok(tools.find((x) => x.spec.name === 'ship_deploy')!.runsCommands);
  await s.api('POST', `/shipping/project/${s.ws}/targets`, TARGET);
  uptimeDeps.get = async (url) => ({ text: 'ok', url });
  const conv = s.app.store.createConversation({ title: 'x', mode: 'coding', workspace: s.ws });
  const ctx = { workspaceDir: s.wsDir, signal: AbortSignal.timeout(10_000), sandbox: s.app.sandbox, conversationId: conv.id };
  const out = await tools.find((x) => x.spec.name === 'ship_deploy')!.run({ target: 'WEB BOX' }, ctx);
  assert.match(out, /Deploy of shop to web box done/);
  await assert.rejects(tools.find((x) => x.spec.name === 'ship_deploy')!.run({ target: 'nope' }, ctx), /no deploy target called/);
  const status = await tools.find((x) => x.spec.name === 'ship_status')!.run({}, ctx);
  assert.match(status, /Project shop\./);
  assert.match(status, /web box on web box \(last: Deploy of shop to web box done/);
});
