// T211 (3.81): the Toolchain card showed Rust with no version after the 3.80 install on the owner's
// server. The step reads cargo's version as root, and cargo (rustup's proxy) looked in root's own
// rustup folders. It now reads her folders; a 3.80 record with Rust but no version is redone once.
// A stand-in cargo prints its version only when pointed at her folders. Invented owner: Alex.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { ROOT } from './helpers.ts';

const fwd = (p: string) => p.replace(/\\/g, '/');
const BASH = (process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'] : ['/bin/bash', '/usr/bin/bash']).find((x) => existsSync(x)) ?? null;
const skip = BASH ? false : 'bash not found';
const tmp = mkdtempSync(join(tmpdir(), 'sara-t211-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const bash = (script: string, env: Record<string, string> = {}) => {
  const r = spawnSync(BASH!, ['-c', script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
};

test('t211 rust version: read from her own rustup folders, not root\'s', { skip }, () => {
  const home = join(tmp, 'home');
  mkdirSync(join(home, '.cargo', 'bin'), { recursive: true });
  const cargo = join(home, '.cargo', 'bin', 'cargo');
  writeFileSync(cargo, `#!/bin/sh\n[ "$RUSTUP_HOME" = "${fwd(home)}/.rustup" ] && [ "$CARGO_HOME" = "${fwd(home)}/.cargo" ] && echo "cargo 1.100.1 (3acc79c0c 2026-11-05)" && exit 0\necho "error: rustup could not choose a version of cargo to run" >&2\nexit 1\n`);
  chmodSync(cargo, 0o755);
  const r = bash(`unset DT_FAKE_RUST RUSTUP_HOME CARGO_HOME; . deploy/lib-devtools.sh; dt_rust_version "${fwd(home)}"`);
  assert.equal(r.out.trim(), '1.100.1');
  assert.equal(bash(`unset DT_FAKE_RUST; . deploy/lib-devtools.sh; dt_rust_version "${fwd(join(tmp, 'nobody'))}"`).out.trim(), '', 'no cargo: nothing');
});

test('t211 update: a 3.80 record with Rust but no version is redone once; one with a version is left alone', { skip }, () => {
  // The update brings 3.81.0 (an app folder with only its package.json).
  const app = join(tmp, 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'sara', version: '3.81.0' }, null, 2));
  const go = (tools: string, version = '3.80.0') => {
    const d = mkdtempSync(join(tmp, 'u'));
    mkdirSync(join(d, 'updater'));
    writeFileSync(join(d, 'updater', 'devtools.json'), `{"state":"installed","via":"update","reason":"","message":"x","at":"2026-12-04T05:22:33Z","version":"${version}","freeGb":20,"tools":{${tools}}}\n`);
    writeFileSync(join(d, 'sara.env'), 'SARA_PORT=7860\n');
    return bash('bash deploy/install-devtools.sh --via update --background', {
      DT_DRY: '1',
      DT_STATUS_FILE: fwd(join(d, 'updater', 'devtools.json')),
      DT_ENV_FILE: fwd(join(d, 'sara.env')),
      DT_HOME: '/var/lib/sara',
      DT_APP_DIR: fwd(app),
      DT_NODE: '/opt/sara/node/bin/node',
    }).out;
  };
  // The owner's server after 3.80 (its record, as written).
  const el8Host = '"dotnet":{"state":"present","version":"10.0.404"},"rust":{"state":"installed"},"tauri":{"state":"installed","code":"webkit40"},"node":{"state":"present","version":"v24.22.1"}';
  assert.match(go(el8Host), /would start in the background: .*--via update --force/);
  assert.match(go(el8Host, '3.81.0'), /already handled \(installed\)/, 'once: not again by the same version');
  assert.match(go('"rust":{"state":"installed","version":"1.100.1"}'), /already handled \(installed\)/);
  assert.match(go('"rust":{"state":"skipped"}'), /already handled \(installed\)/);
});
