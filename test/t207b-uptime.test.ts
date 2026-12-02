// T207 B item 7: watch what I've shipped (src/shipping/uptime.ts). Uptime checks on the tick (5
// minutes or more), a notice with "Start a fix" when an address stops answering and one when it is
// back; new error lines in a log on an SSH server (a stand-in) only after the owner's OK.
import assert from 'node:assert/strict';
import test from 'node:test';
import { shippingConversation } from '../src/shipping/common.ts';
import { shipStore } from '../src/shipping/store.ts';
import { resetShippingTick, shippingTick } from '../src/shipping/tick.ts';
import { checkUrl, logCommand, newProblemLines, uptimeDeps } from '../src/shipping/uptime.ts';
import { rig, shipNotices, type Rig } from './t207b-rig.ts';

const MIN = 60_000;
async function tick(s: Rig, plusMs: number) {
  s.clock.now = new Date(s.clock.now.getTime() + plusMs);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
}

test('T207b uptime: checks are 5 minutes or more apart, http(s) only, no passwords in the address', async (t) => {
  const s = await rig(t);
  const add = (b: Record<string, unknown>) => s.api('POST', '/shipping/monitors', { url: 'https://shop.example.com/health', everyMin: 5, ...b });
  assert.equal((await add({ everyMin: 1 })).status, 400);
  assert.equal((await add({ everyMin: 7 })).status, 400);
  assert.equal((await add({ url: 'ftp://x.example.com' })).status, 400);
  assert.equal((await add({ url: 'https://alex:secret@x.example.com' })).status, 400);
  assert.equal((await add({ workspace: 'nope' })).status, 404);
  const ok = await add({ workspace: s.ws });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.monitor.workspace, 'shop');
  assert.equal(ok.json.approval, undefined, 'no log: no card');
  assert.equal((await s.api('GET', `/shipping/monitors?workspace=${s.ws}`)).json.monitors.length, 1);
});

test('T207b uptime: down → one notice with Start a fix and a push; still down → quiet; up again → said once', async (t) => {
  const s = await rig(t);
  let up = true;
  const gets: string[] = [];
  uptimeDeps.get = async (url) => {
    gets.push(url);
    if (!up) throw Object.assign(new Error('The page answered 503.'), { status: 503 });
    return { text: 'ok', url };
  };
  await s.api('POST', '/shipping/monitors', { url: 'https://shop.example.com/health', everyMin: 5, workspace: s.ws });
  await tick(s, 0);
  assert.equal(gets.length, 1);
  await tick(s, 2 * MIN);
  assert.equal(gets.length, 1, 'not before 5 minutes');
  up = false;
  await tick(s, 3 * MIN);
  assert.equal(gets.length, 2);
  const conv = shippingConversation(s.app, s.ws);
  let n = shipNotices(s.app, conv.id);
  assert.equal(n.length, 1);
  assert.equal(n[0].ship.kind, 'uptime');
  assert.equal(n[0].ship.fix, true);
  assert.match(n[0].text, /isn't answering: The page answered 503/);
  assert.equal(s.pushes.length, 1);
  await tick(s, 5 * MIN);
  assert.equal(shipNotices(s.app, conv.id).length, 1, 'still down: no second notice');
  up = true;
  await tick(s, 5 * MIN);
  n = shipNotices(s.app, conv.id);
  assert.equal(n.length, 2);
  assert.match(n[1].text, /answering again \(down about 10 min\)/);
  assert.equal(shipStore(s.app).run(n[0].ship.runId as number)!.status, 'fixed');
  // Start a fix on the problem opens a coding chat in the project.
  const fix = await s.api('POST', `/shipping/runs/${n[0].ship.runId}/fix`, {});
  assert.equal(fix.status, 200);
  const c = s.app.store.getConversation(fix.json.conversationId)!;
  assert.equal(c.workspace, 'shop');
  const asked = await s.until(() => s.app.store.messages(c.id).find((m) => m.role === 'user'));
  assert.match(asked.content, /stopped answering \(it answered 503\)/);
  assert.match(asked.content, /Ask me before running anything on the server/);
  // Paused: not checked.
  const id = shipStore(s.app).monitors()[0].id;
  await s.api('PUT', `/shipping/monitors/${id}`, { paused: true });
  const before = gets.length;
  await tick(s, 60 * MIN);
  assert.equal(gets.length, before);
});

test('T207b uptime: the real GET follows net-guard’s rules: a private address counts as not answering, nothing is fetched', async (t) => {
  await rig(t);
  const c = await checkUrl('http://192.168.1.10/health');
  assert.equal(c.ok, false);
  assert.match(String(c.error), /public addresses/);
  const l = await checkUrl('http://127.0.0.1:9/health');
  assert.equal(l.ok, false);
});

test('T207b uptime: a log on a server is read only after the OK, only its end, and only new error lines tell', async (t) => {
  const s = await rig(t);
  uptimeDeps.get = async (url) => ({ text: 'ok', url });
  let log = ['start', 'GET / 200', 'ERROR old problem'];
  s.ssh.answers = [{ match: /^tail /, code: 0, get stdout() { return log.join('\n') + '\n'; } } as never];
  const add = await s.api('POST', '/shipping/monitors', { url: 'https://shop.example.com/', everyMin: 15, workspace: s.ws, log: { server: 'web box', path: '/var/log/shop/app.log' } });
  assert.equal(add.status, 200, JSON.stringify(add.json));
  assert.ok(add.json.approval?.approvalId, 'the card is up');
  assert.equal(add.json.monitor.logWaiting, true);
  assert.deepEqual(add.json.monitor.log.words, ['error', 'exception', 'fatal', 'panic', 'traceback']);
  await tick(s, 0);
  assert.equal(s.ssh.commands.length, 0, 'nothing read before the OK');
  s.decide(add.json.approval.conversationId, true);
  await s.until(() => shipStore(s.app).monitors()[0].log?.approvedAt);
  await tick(s, 15 * MIN);
  assert.deepEqual(s.ssh.commands.map((c) => c.command), ["tail -n 200 -- '/var/log/shop/app.log'"]);
  const conv = shippingConversation(s.app, s.ws);
  assert.equal(shipNotices(s.app, conv.id).filter((x) => x.ship.kind === 'log').length, 0, 'the first read only notes where it stands');
  log = [...log, 'GET /cart 200', 'Error: cannot read properties of undefined (cart.total)', 'GET / 200'];
  await tick(s, 15 * MIN);
  const n = shipNotices(s.app, conv.id).filter((x) => x.ship.kind === 'log');
  assert.equal(n.length, 1);
  assert.deepEqual(n[0].ship.lines, ['Error: cannot read properties of undefined (cart.total)']);
  assert.equal(n[0].ship.fix, true);
  await tick(s, 15 * MIN);
  assert.equal(shipNotices(s.app, conv.id).filter((x) => x.ship.kind === 'log').length, 1, 'the same lines again: quiet');
  // Changing the path asks again; until then it isn't read.
  const id = shipStore(s.app).monitors()[0].id;
  const put = await s.api('PUT', `/shipping/monitors/${id}`, { log: { server: 'web1', path: '/var/log/shop/other.log' } });
  assert.ok(put.json.approval?.approvalId);
  const reads = s.ssh.commands.length;
  await tick(s, 15 * MIN);
  assert.equal(s.ssh.commands.length, reads);
  // A path with shell characters is refused; the command quotes the path.
  assert.equal((await s.api('POST', '/shipping/monitors', { url: 'https://x.example.com', everyMin: 5, log: { server: 'web1', path: '/var/log/$(reboot)' } })).status, 400);
  assert.equal(logCommand({ server: 'web1', path: "/var/log/it's.log", words: [] }), `tail -n 200 -- '/var/log/it'\\''s.log'`);
});

test('T207b uptime: new problem lines are found by line, not by position', () => {
  const first = newProblemLines(['a', 'ERROR x'], undefined, ['error']);
  assert.deepEqual(first.found, []);
  const next = newProblemLines(['ERROR x', 'b', 'fatal: y', 'ok'], first.seen, ['error', 'fatal']);
  assert.deepEqual(next.found, ['fatal: y']);
});
