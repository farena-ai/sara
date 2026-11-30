// T128 (docs/ops/NOETREL_IDS.md): the product is called Noetrel now. Every public identifier gets
// the new name next to the old one, and the old one keeps working forever: NOETREL_X env vars,
// the noetrel / noetrel-chat commands, noetrel:// links, x-noetrel-* headers, and the release
// scripts that push the image under both names.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { applyEnvAliases, envValue } from '../src/env-alias.ts';
import { aliasHeaders, bothNames } from '../src/header-alias.ts';
import { CORS_HEADERS } from '../src/other-apps.ts';
import { createSaraServer } from '../src/server.ts';
import { keyIdOf, RELEASE_REPOS, signNotice, verifyNotice } from '../src/update-notice.ts';
import { verifyHeader } from '../src/webhook-verify.ts';
import { checkReleasePresentation } from '../scripts/check-release-presentation.ts';
// @ts-expect-error plain JS module shared with the browser
import { APP_SCHEMES, parsePairLink, saraLink } from '../web/pair-link.js';
import { makeApp, ROOT, tempDir, text } from './helpers.ts';

const BASH = (process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'] : ['/bin/bash', '/usr/bin/bash']).find((b) => existsSync(b));
const noBash = BASH ? false : 'bash not found';
const tmp = mkdtempSync(join(tmpdir(), 'sara-t128-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const fwd = (p: string) => p.replace(/\\/g, '/');
const bash = (script: string, env: Record<string, string> = {}) => {
  const r = spawnSync(BASH!, ['-c', script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', SARA_PORT: '', SARA_INSTANCE: '', ...env } });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
};
const node = (args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
};

// ---- 1. Environment variables -------------------------------------------------------------

test('env: NOETREL_X sets SARA_X, the new name wins, SARA_X alone keeps working, nothing is removed', () => {
  const env: NodeJS.ProcessEnv = { NOETREL_PORT: '7999', SARA_PORT: '7860', SARA_DATA: '/var/lib/sara', NOETREL_PUBLIC_URL: '', NOETREL_: 'x', OTHER: '1' };
  assert.deepEqual(applyEnvAliases(env).sort(), ['SARA_PORT', 'SARA_PUBLIC_URL']);
  assert.equal(env.SARA_PORT, '7999', 'NOETREL wins when both are set');
  assert.equal(env.SARA_DATA, '/var/lib/sara', 'an old name alone is untouched');
  assert.equal(env.SARA_PUBLIC_URL, '', 'an empty value counts as set, like an empty SARA_X');
  assert.equal(env.NOETREL_PORT, '7999', 'the new name stays too');
  assert.equal(env.SARA_, undefined, 'a bare prefix is not a setting');
  assert.equal(env.OTHER, '1');
  assert.equal(envValue('PORT', { NOETREL_PORT: '1', SARA_PORT: '2' }), '1');
  assert.equal(envValue('PORT', { SARA_PORT: '2' }), '2');
  assert.equal(envValue('PORT', {}), undefined);
});

test('env: importing the module mirrors at once, before modules imported after it read anything', () => {
  // The same order as src/main.ts: env-alias first, then a module that reads SARA_* at load.
  const probe = join(tmp, 'probe.mjs');
  writeFileSync(probe, `import ${JSON.stringify(new URL('../src/env-alias.ts', import.meta.url).href)};\nconsole.log(JSON.stringify([process.env.SARA_PORT, process.env.SARA_DATA, process.env.SARA_X_Y]));\n`);
  const r = node([probe], { NOETREL_PORT: '8123', SARA_PORT: '7860', SARA_DATA: '/d', NOETREL_X_Y: 'a b' });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), ['8123', '/d', 'a b']);
});

test('env: the standalone clients (sara-chat, the MCP bridge) read NOETREL_X too', async () => {
  const dir = join(tmp, 'chat-config');
  for (const file of ['clients/cli/sara.ts', 'src/mcp-bridge.ts']) {
    const probe = join(tmp, `probe-${file.split('/').pop()}.mjs`);
    const fn = file.includes('bridge') ? 'chatConfigDir' : 'configDir';
    writeFileSync(probe, `const m = await import(${JSON.stringify(new URL(`../${file}`, import.meta.url).href)});\nconsole.log(m.${fn}(process.env));\n`);
    const r = node([probe], { NOETREL_CHAT_CONFIG_DIR: dir, SARA_CHAT_CONFIG_DIR: '' });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim(), dir, file);
  }
});

test('env: the Linux installers take NOETREL_X as SARA_X (install.sh --dry-run)', { skip: noBash }, () => {
  const root = join(tmp, 'srv');
  mkdirSync(join(root, 'etc', 'systemd', 'system'), { recursive: true });
  const plan = (env: Record<string, string>) => bash('bash deploy/install.sh --dry-run', { SI_ROOT: fwd(root), ...env });
  const viaNew = plan({ NOETREL_INSTANCE: 'work' });
  assert.equal(viaNew.code, 0, viaNew.err);
  assert.match(viaNew.out, /^app_dir=\/opt\/work$/m);
  const both = plan({ NOETREL_INSTANCE: 'team', SARA_INSTANCE: 'work' });
  assert.match(both.out, /^app_dir=\/opt\/team$/m, 'the new name wins');
  const old = plan({ SARA_INSTANCE: 'work' });
  assert.match(old.out, /^app_dir=\/opt\/work$/m, 'SARA_X alone still works');
});

// ---- 2. Commands -----------------------------------------------------------------------------

test('CLI: noetrel-chat is installed next to sara-chat, runs the same program and says noetrel in its help', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'clients/cli/package.json'), 'utf8')) as { bin: Record<string, string> };
  assert.deepEqual(pkg.bin, { 'sara-chat': 'bin/sara-chat.mjs', 'noetrel-chat': 'bin/noetrel-chat.mjs' });
  const env = { SARA_CHAT_CONFIG_DIR: join(tmp, 'cfg-help') };
  const help = node(['clients/cli/bin/noetrel-chat.mjs', '--help'], env);
  assert.equal(help.code, 0, help.err);
  assert.match(help.out, /^ {2}noetrel-chat login <server>/m);
  assert.doesNotMatch(help.out.replace('(sara-chat still works', ''), /sara-chat/);
  assert.match(help.out, /sara-chat still works/);
  const v1 = node(['clients/cli/bin/noetrel-chat.mjs', '--version'], env);
  const v0 = node(['clients/cli/bin/sara-chat.mjs', '--version'], env);
  assert.equal(v1.code, 0, v1.err);
  assert.equal(v1.out, v0.out, 'the same program under both names');
  assert.match(v0.out, /\d+\.\d+\.\d+/);
  assert.match(readFileSync(join(ROOT, 'clients/cli/bin/noetrel-chat.cmd'), 'utf8'), /\r\nnode "%~dp0\.\.\\sara\.ts" %\*\r\n$/);
});

test('CLI: the sh launcher for noetrel-chat runs sara.ts', { skip: noBash }, () => {
  const r = bash('sh clients/cli/bin/noetrel-chat --version', { SARA_CHAT_CONFIG_DIR: fwd(join(tmp, 'cfg-sh')) });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\d+\.\d+\.\d+/);
});

test('CLI: the Linux admin command says noetrel in its help and that sara still works; other instances keep their name', { skip: noBash }, () => {
  const main = bash('bash deploy/sara help');
  assert.equal(main.code, 0, main.err);
  assert.match(main.out, /^ {2}noetrel status {11}is Sara running/m, 'columns stay aligned');
  assert.match(main.out, /^ {2}noetrel update /m);
  assert.doesNotMatch(main.out, /^ {2}sara /m);
  assert.match(main.out, /sara still works: it is the same command/);
  const work = join(tmp, 'work-cmd');
  writeFileSync(work, readFileSync(join(ROOT, 'deploy/sara'), 'utf8').replace(/^SARA_INSTANCE_NAME=sara /m, 'SARA_INSTANCE_NAME=work '));
  const other = bash(`bash "${fwd(work)}" help`);
  assert.equal(other.code, 0, other.err);
  assert.match(other.out, /^ {2}work status {14}is Sara running/m);
  assert.doesNotMatch(other.out, /noetrel|still works/);
});

test('CLI: the Windows admin command says noetrel in its help', () => {
  const r = node(['src/sara-windows.ts', 'help']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^ {2}noetrel status /m);
  assert.match(r.out, /sara still works/);
});

// ---- 3. URL scheme -----------------------------------------------------------------------------

test('scheme: noetrel://pair is read like sara://pair; links and QR codes keep using sara://', () => {
  assert.deepEqual(APP_SCHEMES, ['sara', 'noetrel']);
  const origin = 'https://sara.example.com:8443';
  const link = saraLink(origin, 'K7QM-2XPA-9TRB');
  assert.ok(link.startsWith('sara://pair?'), 'emitted links stay sara:// (every app in the field reads it)');
  assert.deepEqual(parsePairLink(link), { server: origin, code: 'K7QM-2XPA-9TRB' });
  assert.deepEqual(parsePairLink(link.replace('sara://', 'noetrel://')), { server: origin, code: 'K7QM-2XPA-9TRB' });
  assert.deepEqual(parsePairLink(`NOETREL://pair?s=${encodeURIComponent(origin)}`), { server: origin, code: null });
  for (const bad of ['https://pair?s=x', 'other://pair?s=x', 'noetrel://open?s=x', 'noetrel://pair?c=1', '', null]) assert.equal(parsePairLink(bad), null, String(bad));
});

// ---- 4. Headers -------------------------------------------------------------------------------

test('headers: x-noetrel-* is read as x-sara-*, never overrides one a proxy or door set, and the proxy secret has no new name', () => {
  const req = { headers: { 'x-noetrel-companion': 'mira', 'x-noetrel-conversation': 'c1', 'x-sara-history': 'client', 'x-noetrel-history': 'server', 'x-noetrel-proxy': 'guess', 'x-noetrel-': 'x', host: 'h' } as Record<string, string> };
  aliasHeaders(req);
  assert.deepEqual(req.headers, { 'x-sara-companion': 'mira', 'x-sara-conversation': 'c1', 'x-sara-history': 'client', host: 'h' });
  const once = { headers: { ...req.headers } };
  aliasHeaders(once);
  assert.deepEqual(once.headers, req.headers, 'idempotent');
  assert.deepEqual(bothNames('x-sara-companion'), ['x-sara-companion', 'x-noetrel-companion']);
  const cors = CORS_HEADERS.split(', ');
  for (const h of ['conversation', 'history', 'companion']) assert.ok(cors.includes(`x-sara-${h}`) && cors.includes(`x-noetrel-${h}`), h);
});

test('headers: a webhook token in X-Noetrel-Token is checked like X-Sara-Token', () => {
  assert.deepEqual(verifyHeader({ 'x-noetrel-token': 'abc' }, 'abc'), { ok: true });
  assert.deepEqual(verifyHeader({ 'x-sara-token': 'abc' }, 'abc'), { ok: true });
  assert.equal(verifyHeader({ 'x-noetrel-token': 'nope' }, 'abc').ok, false);
  assert.equal(verifyHeader({}, 'abc').ok, false);
});

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T10:00:00Z') };
const app = makeApp(dir, clock);
app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString() });
const auth = new OwnerAuth(dir, () => clock.now);
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
let base = '';
let key = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  key = auth.createApiKey('Scripts').token;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});
const v1 = async (content: string, headers: Record<string, string>) => {
  app.script.push(text('Noted.'));
  const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...headers }, body: JSON.stringify({ model: 'sara', messages: [{ role: 'user', content }] }) });
  assert.equal(r.status, 200, await r.clone().text());
  await r.text();
  // The conversation's own messages (the system prompt may recall other conversations).
  return app.requests.at(-1)!.messages.filter((m) => m.role !== 'system').map((m) => m.content).join('\n');
};

test('headers: on the server, X-Noetrel-Conversation picks the same conversation as X-Sara-Conversation', async () => {
  await v1('the pelican is called Gus', { 'x-noetrel-conversation': 'pelican' });
  assert.match(await v1('what is the pelican called?', { 'x-sara-conversation': 'pelican' }), /called Gus/, 'one conversation under both names');
  assert.doesNotMatch(await v1('what is the pelican called?', { 'x-noetrel-conversation': 'other' }), /called Gus/, 'another key is another conversation');
});

// ---- 5. Release: update notice, README links, GHCR under both names ---------------------------

test('updates: a signed notice is accepted with the farena-ai/sara addresses (what is signed today) or the renamed ones; no other', () => {
  assert.deepEqual([...RELEASE_REPOS], ['farena-ai/sara', 'farena-ai/noetrel']);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64');
  const keys = { [keyIdOf(pub)]: pub };
  const notice = (repo: string) => signNotice({ version: '9.1.0', date: '2026-12-01T12:00:00Z', minSupported: '3.0.0', security: false, assets: { 'win32-x64': { name: 'Sara-Setup-9.1.0.exe', url: `https://github.com/${repo}/releases/download/v9.1.0/Sara-Setup-9.1.0.exe`, sha256: 'a'.repeat(64), size: 1 } } }, privateKey);
  assert.equal(verifyNotice(notice('farena-ai/sara'), { keys }).ok, true);
  assert.equal(verifyNotice(notice('farena-ai/noetrel'), { keys }).ok, true);
  assert.equal(verifyNotice(notice('someone/noetrel'), { keys }).ok, false);
});

test('README release links may name farena-ai/noetrel or farena-ai/sara', () => {
  const root = mkdtempSync(join(tmp, 'readme-'));
  const files = ['README.md', 'README.es.md', 'README.fr.md', 'README.de.md', 'README.pt-BR.md', 'README.it.md'];
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '9.1.0' }));
  const write = (repo: string) => {
    for (const f of files) writeFileSync(join(root, f), `# X\n\n<a href="${repo}/releases/latest">Download</a> <a href="docs/INSTALL.md">Install</a> <a href="${repo}">Star</a>\n\n> **Status:** 9.1.0, out.\n\n## New\n\n<!-- sara:recent-releases:start -->\n| Version | What |\n| --- | --- |\n| **[9.1.0](${repo}/releases/tag/v9.1.0)** | Things. |\n<!-- sara:recent-releases:end -->\n`);
  };
  for (const repo of ['https://github.com/farena-ai/noetrel', 'https://github.com/farena-ai/sara']) {
    write(repo);
    assert.doesNotThrow(() => checkReleasePresentation(root), repo);
  }
  write('https://github.com/someone/else');
  assert.throws(() => checkReleasePresentation(root), /first release row/);
});

const HEX = (c: string) => c.repeat(64);
function fakeRegistry(o: { private?: string; sara?: string } = {}) {
  const bin = mkdtempSync(join(tmp, 'bin-'));
  const log = join(bin, 'pushes.log');
  writeFileSync(join(bin, 'podman'), `#!/usr/bin/env bash
case "$1 $2" in
  "manifest inspect") echo '{"manifests":[{"digest":"sha256:${HEX('1')}"},{"digest":"sha256:${HEX('2')}"}]}' ;;
  "images --digests") printf 'sha256:${HEX('1')} sha256:${HEX('c')}\\nsha256:${HEX('2')} sha256:${HEX('d')}\\n' ;;
  "manifest push") echo "$@" >> "$FAKE_LOG" ;;
esac
`);
  writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash
url="\${@: -1}"; head=0; for a in "$@"; do [ "$a" = -I ] && head=1; done
case "$url" in
  *token*) echo '{"token":"T"}'; exit 0 ;;
esac
repo="\${url#https://ghcr.io/v2/}"; repo="\${repo%%/manifests/*}"
[ -n "$FAKE_PRIVATE" ] && [ "$repo" = "$FAKE_PRIVATE" ] && exit 0
if [ $head = 1 ]; then top="$FAKE_TOP"; [ "$repo" = farena-ai/sara ] && [ -n "$FAKE_TOP_SARA" ] && top="$FAKE_TOP_SARA"; printf 'HTTP/2 200\\r\\ndocker-content-digest: %s\\r\\n' "$top"; exit 0; fi
case "$url" in
  *sha256:${HEX('1')}) echo '{"config":{"mediaType":"x","digest":"sha256:${HEX('c')}"}}' ;;
  *sha256:${HEX('2')}) echo '{"config":{"mediaType":"x","digest":"sha256:${HEX('d')}"}}' ;;
  *) echo '{"manifests":[{"digest":"sha256:${HEX('1')}"},{"digest":"sha256:${HEX('2')}"}]}' ;;
esac
`);
  const script = join(bin, 'ship-ghcr.sh');
  writeFileSync(script, readFileSync(join(ROOT, 'docs/ops/ship-ghcr.sh.in'), 'utf8').replace(/@V@/g, '9.1.0').replace(/@NAMES@/g, 'farena-ai/noetrel farena-ai/sara'));
  const out = join(bin, 'digest');
  const r = bash(`F="${fwd(bin)}"; command -v cygpath >/dev/null && F="$(cygpath -u "$F")"; chmod +x "$F/podman" "$F/curl"; PATH="$F:$PATH" bash "$F/ship-ghcr.sh"`, {
    FAKE_LOG: fwd(log), GHCR_DIGEST_FILE: fwd(out), FAKE_TOP: `sha256:${HEX('e')}`, FAKE_TOP_SARA: o.sara ?? '', FAKE_PRIVATE: o.private ?? '',
  });
  return { ...r, pushes: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [], digest: existsSync(out) ? readFileSync(out, 'utf8').trim() : '' };
}

test('release: the tested image goes to GHCR as noetrel AND sara, both tags, and both must serve one digest', { skip: noBash }, () => {
  const ok = fakeRegistry();
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.deepEqual(ok.pushes.map((l) => l.split(' ').at(-1)), ['docker://ghcr.io/farena-ai/noetrel:9.1.0', 'docker://ghcr.io/farena-ai/noetrel:latest', 'docker://ghcr.io/farena-ai/sara:9.1.0', 'docker://ghcr.io/farena-ai/sara:latest']);
  assert.ok(ok.pushes.every((l) => l.startsWith('manifest push --all --format v2s2 sara:9.1.0 ')), 'the tested local image, every platform');
  assert.equal(ok.digest, `sha256:${HEX('e')}`);

  const priv = fakeRegistry({ private: 'farena-ai/noetrel' });
  assert.notEqual(priv.code, 0);
  assert.match(priv.out, /ghcr\.io\/farena-ai\/noetrel can't be read without signing in: make the package public/);
  assert.equal(priv.digest, '', 'nothing recorded: publish stops before the GitHub release');

  const split = fakeRegistry({ sara: `sha256:${HEX('f')}` });
  assert.notEqual(split.code, 0);
  assert.match(split.out, /does not match the tested images|another digest/);
});

test('release: ship-release.sh plan names the renamed repository, the title, both images and both packages', { skip: noBash || (process.platform !== 'win32' && 'the ship script runs on the Windows dev PC') }, () => {
  const r = bash('bash docs/ops/ship-release.sh plan 9.1.0', { SARA_SHIP_SCRATCH: fwd(join(tmp, 'ship')) });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^repository +github\.com\/farena-ai\/noetrel \(release "Noetrel 9\.1\.0", tag v9\.1\.0\)$/m);
  assert.match(r.out, /ghcr\.io\/farena-ai\/noetrel:9\.1\.0\+latest +ghcr\.io\/farena-ai\/sara:9\.1\.0\+latest/);
  assert.match(r.out, /^notice URLs +https:\/\/github\.com\/farena-ai\/sara\/releases\/download\/v9\.1\.0\//m, 'the notice keeps the address every app trusts');
  assert.match(r.out, /BackstageCoding\.Sara +BackstageCoding\.Noetrel/);
  assert.match(r.out, /Casks\/sara\.rb and Casks\/noetrel\.rb/);
});
