// T212 C12: infrastructure as code (src/platform/infra.ts). Starters for Docker Compose, Terraform and
// Ansible are written into the project; a plan changes nothing; an apply runs only after the owner's OK
// on the card that shows the plan and the cost note, and only while the files still match the plan.
// Commands go through `platformDeps.run`, a stand-in here: no Docker, Terraform, Ansible or cloud is
// called. The approval card is a stand-in too (as in t208d-routes). Invented owner: Alex.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import { platformDeps } from '../src/platform/common.ts';
import { applyablePlan, planChanges, planLines, startPlan, writeStarter } from '../src/platform/infra.ts';
import { createInfraTools } from '../src/platform/infra-tools.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createInfraRoutes } from '../src/routes/infra.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

const MAC = { id: 'srv-box', name: 'Alex box', host: 'box.example.com', user: 'alex', fingerprint: 'SHA256:x' };
const TF_PLAN = `Terraform will perform the following actions:

  # docker_container.app will be created
  + resource "docker_container" "app" {
      + name = "weather-desk"
    }

Plan: 1 to add, 0 to change, 0 to destroy.`;

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-04T15:00:00Z') };
  const app: TestApp = makeApp(dir, clock);
  (app as unknown as { ssh: unknown }).ssh = { find: (ref: string) => (ref === MAC.id || ref === MAC.name ? MAC : undefined), list: () => [MAC] };
  const saved = { ...platformDeps };
  const calls: { dir: string; cmd: string; env: Record<string, string> }[] = [];
  let answer = (cmd: string) => ({ code: 0, output: /terraform plan/.test(cmd) ? TF_PLAN : /apply/.test(cmd) ? 'Apply complete! Resources: 1 added, 0 changed, 0 destroyed.' : 'ok' });
  platformDeps.run = async (_app, d, cmd, o = {}) => {
    calls.push({ dir: d, cmd, env: o.env ?? {} });
    return answer(cmd);
  };
  t.after(() => {
    Object.assign(platformDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'weather-desk', scripts: { start: 'node server.js' } }));
  const p = () => app.planner!.projects().find((x) => x.id === pid)!;
  return { app, clock, pid, ws, p, calls, setAnswer: (f: typeof answer) => void (answer = f) };
}

type Card = { conv: string; name: string; summary: string; args: Record<string, unknown>; run: () => Promise<string>; onDone?: (r: { ok: boolean; status: string; text: string }) => void };

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const cards: Card[] = [];
  const ctx = { app, opts, active: new Map(), requestApproval: (conv: string, name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>, onDone?: Card['onDone']) => cards.push({ conv, name, summary, args, run, ...(onDone ? { onDone } : {}) }) } as unknown as RouteCtx;
  const handler = createInfraRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  return { call, cards };
}

test('t212c infra: starters are written into the project; files already there are kept; no secrets in them', async (t) => {
  const { app, ws, p } = setup(t);
  const c = writeStarter(app, p(), { stack: 'compose', db: 'postgres', port: 3000 });
  assert.deepEqual(c.files.sort(), ['Dockerfile', 'compose.yaml']);
  const compose = readFileSync(join(ws, 'compose.yaml'), 'utf8');
  assert.match(compose, /postgres/);
  assert.match(compose, /3000/);
  assert.match(c.cost, /^Free/);
  writeFileSync(join(ws, 'compose.yaml'), 'services: {}\n');
  assert.deepEqual(writeStarter(app, p(), { stack: 'compose' }).kept, ['compose.yaml']);
  assert.equal(readFileSync(join(ws, 'compose.yaml'), 'utf8'), 'services: {}\n', 'his own file stays');
  const tf = writeStarter(app, p(), { stack: 'terraform', template: 'hetzner' });
  assert.ok(tf.files.every((f) => f.startsWith('infra/terraform/')));
  assert.match(tf.cost, /Costs money/);
  const a = writeStarter(app, p(), { stack: 'ansible', server: 'Alex box' });
  assert.ok(a.files.includes('infra/ansible/playbook.yml'));
  const inventory = a.files.map((f) => readFileSync(join(ws, f), 'utf8')).join('\n');
  assert.match(inventory, /box\.example\.com/);
  assert.match(inventory, /SARA_SSH_KEY/, 'the key comes from the environment');
  assert.throws(() => writeStarter(app, p(), { stack: 'pulumi' }));
  assert.throws(() => writeStarter(app, p(), { stack: 'compose', port: 70000 }), /port/);
});

test('t212c infra: a plan is capped and changes nothing; the apply card shows the plan and the cost; Deny runs nothing, Allow applies the saved plan', async (t) => {
  const { app, pid, ws, p, calls } = setup(t);
  const { call, cards } = await serve(t, app);
  assert.equal((await call(`/infra/${pid}/iac/plan`, 'POST', { stack: 'terraform' })).status, 409, 'no files yet');
  assert.equal((await call(`/infra/${pid}/iac/starter`, 'POST', { stack: 'terraform', template: 'docker' })).status, 200);
  assert.equal((await call(`/infra/${pid}/iac/apply`, 'POST', { stack: 'terraform' })).status, 409, 'no plan yet');
  const { done } = startPlan(app, p(), 'terraform');
  const plan = await done;
  assert.equal(plan.status, 'ok', plan.output);
  assert.deepEqual(plan.changes, { add: 1, change: 0, destroy: 0 });
  assert.deepEqual(calls.map((c) => c.cmd.replace(/^nice -n 10 /, '')), ['terraform init -input=false -no-color', 'terraform plan -input=false -no-color -parallelism=2 -out=tfplan']);
  assert.ok(calls.every((c) => c.dir === join(ws, 'infra', 'terraform')));
  assert.equal(calls[0].env.GOMAXPROCS, '2');
  if (process.platform !== 'win32') assert.match(calls[0].cmd, /^nice -n 10 /);
  // The card: the plan's lines and the cost; nothing runs before the answer.
  let r = await call(`/infra/${pid}/iac/apply`, 'POST', { stack: 'terraform' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.run.status, 'waiting');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, 'infra_apply');
  assert.match(cards[0].summary, /Apply the Terraform plan of Weather Desk \(infra\/terraform\): 1 to add, 0 to change, 0 to destroy\. Free/);
  assert.ok((cards[0].args.plan as string[]).some((l) => /docker_container\.app will be created/.test(l)));
  assert.match(String(cards[0].args.cost), /Free/);
  assert.equal(calls.length, 2);
  assert.equal((await call(`/infra/${pid}/iac/apply`, 'POST', { stack: 'terraform' })).status, 409, 'one card at a time');
  cards[0].onDone!({ ok: false, status: 'stopped', text: '' });
  assert.equal((await call(`/infra/${pid}/iac/runs/${r.json.run.id}`)).json.run.status, 'declined');
  assert.equal(calls.length, 2, 'Deny ran nothing');
  r = await call(`/infra/${pid}/iac/apply`, 'POST', { stack: 'terraform' });
  assert.match(await cards[1].run(), /Terraform applied: ok/);
  assert.equal(calls.at(-1)!.cmd.replace(/^nice -n 10 /, ''), 'terraform apply -input=false -no-color -parallelism=2 tfplan', 'the saved plan, nothing else');
  assert.equal((await call(`/infra/${pid}/iac/runs/${r.json.run.id}`)).json.run.status, 'ok');
});

test('t212c infra: a plan is refused for apply when the files changed, it is old, or it has no changes', async (t) => {
  const { app, clock, ws, p, setAnswer } = setup(t);
  writeStarter(app, p(), { stack: 'terraform', template: 'docker' });
  await startPlan(app, p(), 'terraform').done;
  appendFileSync(join(ws, 'infra', 'terraform', 'main.tf'), '\n# changed\n');
  assert.throws(() => applyablePlan(app, p(), 'terraform'), /files changed since the plan/);
  await startPlan(app, p(), 'terraform').done;
  clock.now = new Date(clock.now.getTime() + 2 * 3600_000);
  assert.throws(() => applyablePlan(app, p(), 'terraform'), /more than an hour old/);
  setAnswer(() => ({ code: 0, output: 'No changes. Your infrastructure matches the configuration.' }));
  await startPlan(app, p(), 'terraform').done;
  assert.throws(() => applyablePlan(app, p(), 'terraform'), /nothing to apply/);
  setAnswer(() => ({ code: 127, output: 'terraform: command not found' }));
  const missing = await startPlan(app, p(), 'terraform').done;
  assert.equal(missing.status, 'failed');
  assert.match(missing.title, /Terraform isn’t on this computer/);
  assert.ok(!existsSync(join(ws, 'infra', 'terraform', 'terraform.tfstate')));
});

test('t212c infra: what a plan says, and her tools (the apply asks with the plan; a missing plan refuses)', async (t) => {
  assert.deepEqual(planChanges('ansible', 'PLAY RECAP\nbox : ok=4 changed=2 unreachable=0\n'), { changed: 2 });
  assert.deepEqual(planChanges('ansible', 'PLAY RECAP\nbox : ok=4 changed=0\n'), { changed: 0, none: true });
  assert.deepEqual(planChanges('compose', ' Container web  Creating\n Container db  Creating'), { changed: 2 });
  assert.deepEqual(planLines({ output: `$ terraform plan\n${TF_PLAN}` } as never).slice(0, 2), ['  # docker_container.app will be created', '  + resource "docker_container" "app" {']);
  const { app, pid, p } = setup(t);
  const tools = createInfraTools(() => app);
  const plan = tools.find((x) => x.spec.name === 'infra_plan')!;
  const apply = tools.find((x) => x.spec.name === 'infra_apply')!;
  assert.equal(apply.defaultPermission, 'ask');
  assert.equal(plan.asksFirst!({ action: 'plan', stack: 'ansible' }), true, 'Ansible’s check signs in to his server');
  assert.equal(plan.asksFirst!({ action: 'plan', stack: 'terraform' }), false);
  const conv = app.store.createConversation({ title: 'x', projectId: pid });
  const ctx = { conversationId: conv.id } as never;
  assert.match(String((await apply.prepare!({ stack: 'terraform' }, ctx) as { refuse?: string }).refuse), /Make a Terraform plan first/);
  await plan.run({ action: 'starter', stack: 'terraform', template: 'cloudflare-pages' }, ctx);
  assert.match(await plan.run({ action: 'plan', stack: 'terraform' }, ctx), /It would: 1 to add/);
  const prep = (await apply.prepare!({ stack: 'terraform' }, ctx)) as { summary?: string };
  assert.match(String(prep.summary), /Free on the Cloudflare Pages free plan/);
  assert.match(String(prep.summary), /The plan \(#\d+\):\n {2}# docker_container\.app will be created/);
  assert.match(await apply.run({ stack: 'terraform' }, ctx), /Terraform applied/);
  assert.match(await plan.run({}, ctx), /Terraform: \d+ files? \(cloudflare-pages\); last apply/);
  void p;
});

test('t212c infra: household members and the demo get 403', async (t) => {
  const { app, pid } = setup(t);
  const { call } = await serve(t, app, { member: true });
  assert.equal((await call(`/infra/${pid}`)).status, 403);
  assert.equal((await call(`/infra/${pid}/iac/starter`, 'POST', { stack: 'compose' })).status, 403);
  const demo = await serve(t, app, { demo: true });
  assert.equal((await demo.call(`/infra/${pid}`)).status, 403);
});
