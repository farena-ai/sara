// T212 C11: deploy targets of more kinds (src/shipping/deploy-kinds.ts). Cloud targets (Cloudflare Pages,
// Fly, Vercel) run from this computer through `deployDeps`, a stand-in here: nothing real is deployed and
// no cloud is called. Every deploy waits for the owner's OK on a card that carries a plain cost note; a
// branch other than the production one deploys as a preview with its own address; Fly never makes an
// app; tokens come from the project's secrets and are masked in the output. Invented owner: Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setSecret } from '../src/platform/secrets.ts';
import { deployDeps, serverTemplate } from '../src/shipping/deploy-kinds.ts';
import { shipStore } from '../src/shipping/store.ts';
import { createShippingTools } from '../src/shipping/tools.ts';
import { uptimeDeps } from '../src/shipping/uptime.ts';
import { rig, type Rig } from './t207b-rig.ts';

async function finished(s: Rig, id: number) {
  return s.until(() => {
    const x = shipStore(s.app).run(id)!;
    return !['waiting', 'running'].includes(x.status) && x;
  });
}

/** The project "shop" as a planner project (its secrets are the deploy tokens). */
function project(s: Rig): number {
  const pid = s.app.planner!.projectId('Weather Desk')!;
  s.app.planner!.updateProject(pid, { workspace: s.ws });
  return pid;
}

function fakeRun(t: { after: (fn: () => void) => void }, answer: (cmd: string) => { code: number; output: string } = () => ({ code: 0, output: 'done' })) {
  const saved = deployDeps.run;
  const calls: { cmd: string; env: Record<string, string> }[] = [];
  deployDeps.run = async (_app, _dir, cmd, env) => {
    calls.push({ cmd, env });
    return answer(cmd);
  };
  t.after(() => void (deployDeps.run = saved));
  return calls;
}

test('t212c deploy: a cloud target needs no server, says its cost and runs only after the OK; a branch is a preview', async (t) => {
  const s = await rig(t);
  const pid = project(s);
  const calls = fakeRun(t);
  const gets: string[] = [];
  uptimeDeps.get = async (url) => (gets.push(url), { text: 'ok', url });
  const add = (b: Record<string, unknown>) => s.api('POST', `/shipping/project/${s.ws}/targets`, { name: 'pages', kind: 'cloudflare-pages', ...b });
  assert.equal((await add({ site: '' })).status, 400, 'a Pages target names its project');
  assert.equal((await add({ site: 'Shop Site' })).status, 400);
  assert.equal((await add({ site: 'shop', dir: '../up' })).status, 400);
  const ok = await add({ site: 'shop', dir: 'dist', build: 'npm run build' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const tg = ok.json.targets[0];
  assert.equal(tg.server, '');
  assert.equal(tg.extras.kind, 'cloudflare-pages');
  assert.match(tg.cost, /free plan/);
  assert.deepEqual(tg.secrets, ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
  // Without the tokens the deploy stops before running anything.
  let r = await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, {});
  s.decide(r.json.conversationId, true);
  let run = await finished(s, r.json.run.id);
  assert.equal(run.status, 'failed');
  assert.match(run.output, /Missing project secrets: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID/);
  assert.equal(calls.length, 0);
  setSecret(s.app, pid, 'CLOUDFLARE_API_TOKEN', 'cf-alex-55512345', 'Pages');
  setSecret(s.app, pid, 'CLOUDFLARE_ACCOUNT_ID', 'acct-alex-1', 'Pages');
  // A preview of a branch: the card says so and carries the cost; Deny runs nothing.
  r = await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, { branch: 'feature/Login' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const card = s.pushes.at(-1)!.text; // the card's line, as the phone notice carries it
  assert.match(card, /as a preview of the branch feature\/Login/);
  assert.match(card, /free plan/);
  s.decide(r.json.conversationId, false);
  assert.equal((await finished(s, r.json.run.id)).status, 'declined');
  assert.equal(calls.length, 0);
  r = await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, { branch: 'feature/Login' });
  s.decide(r.json.conversationId, true);
  run = await finished(s, r.json.run.id);
  assert.equal(run.status, 'ok', run.output);
  assert.equal(calls.length, 2);
  assert.match(calls[0].cmd, /npm run build$/);
  assert.match(calls[1].cmd, /wrangler@3 pages deploy dist --project-name shop --branch feature\/Login/);
  assert.equal(calls[1].env.CLOUDFLARE_API_TOKEN, 'cf-alex-55512345', 'the token goes in the environment');
  assert.equal(calls[1].env.GOMAXPROCS, '2');
  assert.ok(!calls[1].cmd.includes('cf-alex'), 'and never on the command line');
  assert.equal(run.data.url, 'https://feature-login.shop.pages.dev');
  assert.deepEqual(gets, ['https://feature-login.shop.pages.dev'], 'a preview is checked at its own address');
  const view = await s.api('GET', `/shipping/project/${s.ws}`);
  assert.deepEqual(view.json.targets[0].previews.map((p: { branch: string; url: string }) => [p.branch, p.url]), [['feature/Login', 'https://feature-login.shop.pages.dev']]);
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, { branch: 'bad..name' })).status, 400);
  assert.equal(s.ssh.commands.length, 0);
});

test('t212c deploy: Fly deploys only to an app he made; the token is masked in the output', async (t) => {
  const s = await rig(t);
  const pid = project(s);
  setSecret(s.app, pid, 'FLY_API_TOKEN', 'fly-alex-778899', 'Fly');
  uptimeDeps.get = async (url) => ({ text: 'ok', url });
  let missing = true;
  const calls = fakeRun(t, (cmd) => (/flyctl status/.test(cmd) && missing ? { code: 1, output: 'Error: Could not find App "shop"' } : { code: 0, output: 'deployed with fly-alex-778899' }));
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/targets`, { name: 'fly', kind: 'fly' })).status, 400, 'Fly needs the app name');
  const tg = (await s.api('POST', `/shipping/project/${s.ws}/targets`, { name: 'fly', kind: 'fly', site: 'shop' })).json.target;
  assert.match((await s.api('GET', `/shipping/project/${s.ws}`)).json.targets[0].cost, /bills by use/);
  let r = await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, {});
  s.decide(r.json.conversationId, true);
  let run = await finished(s, r.json.run.id);
  assert.equal(run.status, 'failed');
  assert.match(run.output, /Sara never makes one/);
  assert.equal(calls.length, 1, 'no deploy, no app made');
  assert.ok(!calls.some((c) => /apps create|launch/.test(c.cmd)));
  missing = false;
  r = await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, {});
  s.decide(r.json.conversationId, true);
  run = await finished(s, r.json.run.id);
  assert.equal(run.status, 'ok', run.output);
  assert.match(calls.at(-1)!.cmd, /flyctl deploy --app shop --remote-only --ha=false/);
  assert.ok(!run.output.includes('fly-alex-778899'), 'masked');
  assert.equal(run.data.url, 'https://shop.fly.dev');
});

test('t212c deploy: a systemd target is written from its short form; {branch} and {site} are filled on the server', async (t) => {
  const s = await rig(t);
  uptimeDeps.get = async (url) => ({ text: 'ok', url });
  const r = await s.api('POST', `/shipping/project/${s.ws}/targets`, { name: 'box', kind: 'systemd', server: 'web1', site: 'shop', service: 'shop-{branch}', previewUrl: 'https://{branch}.preview.example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const tg = r.json.target;
  assert.deepEqual(tg.commands, serverTemplate({ kind: 'systemd', dir: '/srv/{site}', service: 'shop-{branch}' }).commands);
  assert.match(r.json.targets[0].cost, /your own server/);
  const d = await s.api('POST', `/shipping/project/${s.ws}/targets/${tg.id}/deploy`, { branch: 'next' });
  s.decide(d.json.conversationId, true);
  const run = await finished(s, d.json.run.id);
  assert.equal(run.status, 'ok', run.output);
  assert.deepEqual(s.ssh.commands.map((c) => c.command), [
    'cd /srv/shop-next && git fetch --prune origin && git checkout next && git pull --ff-only origin next',
    'cd /srv/shop-next && if [ -f package.json ]; then nice -n 10 npm ci && nice -n 10 npm run build --if-present; fi',
    'sudo systemctl restart shop-next',
  ]);
  assert.equal(run.data.url, 'https://next.preview.example.com');
  // A container target needs a server too.
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/targets`, { name: 'c', kind: 'container' })).status, 400);
});

test('t212c deploy: her tool shows the kind and the cost on the card and runs a preview', async (t) => {
  const s = await rig(t);
  const pid = project(s);
  setSecret(s.app, pid, 'VERCEL_TOKEN', 'vc-alex-1234567', 'Vercel');
  const calls = fakeRun(t, () => ({ code: 0, output: 'Preview: https://shop-git-next-alex.vercel.app' }));
  uptimeDeps.get = async (url) => ({ text: 'ok', url });
  await s.api('POST', `/shipping/project/${s.ws}/targets`, { name: 'vercel', kind: 'vercel' });
  const tool = createShippingTools(() => s.app).find((x) => x.spec.name === 'ship_deploy')!;
  assert.equal(tool.isAvailable, undefined, 'a cloud target needs no SSH');
  const prep = await tool.prepare!({ project: s.ws, target: 'vercel', branch: 'next' }, {} as never);
  assert.match(String((prep as { summary?: string }).summary), /Vercel.*as a preview of the branch next.*Hobby plan/);
  const out = await tool.run({ project: s.ws, target: 'vercel', branch: 'next' }, {} as never);
  assert.match(out, /Preview of next/);
  assert.ok(!calls[0].cmd.includes('--prod'), 'a preview is not production');
  assert.ok(!calls[0].cmd.includes('vc-alex'));
  await tool.run({ project: s.ws, target: 'vercel' }, {} as never);
  assert.match(calls.at(-1)!.cmd, /--prod$/);
});
