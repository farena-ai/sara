// T176: a fake npm-cli.js (no network). `view` answers from the registry file named by
// FAKE_NPM_REGISTRY; `install <name>@<version> --prefix <dir>` writes node_modules/<name>/package.json
// there (and package.json with --save-exact). Every call is logged to FAKE_NPM_LOG (argv and the
// npm settings it was given), so the tests can check nothing global was ever asked for.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const argv = process.argv.slice(2);
const reg = JSON.parse(fs.readFileSync(process.env.FAKE_NPM_REGISTRY, 'utf8'));
if (process.env.FAKE_NPM_LOG) fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ argv, global: process.env.npm_config_global, location: process.env.npm_config_location, cwd: process.cwd() }) + '\n');
const fail = (code, msg) => {
  process.stderr.write(`npm error code ${code}\nnpm error ${msg}\nnpm error A complete log of this run can be found in: /tmp/x.log\n`);
  process.exit(1);
};
const spec = (s) => {
  const at = s.lastIndexOf('@');
  return at > 0 ? { name: s.slice(0, at), want: s.slice(at + 1) } : { name: s, want: '' };
};
if (process.env.npm_config_global !== 'false') fail('EGLOBAL', 'npm_config_global was not false');
if (argv.some((a) => a === '-g' || a === '--global' || /^--location=(global|user)$/.test(a))) fail('EGLOBAL', 'a global install was asked for');

if (argv[0] === 'view') {
  const { name, want } = spec(argv[1]);
  const pkg = reg[name];
  if (!pkg || pkg.offline) {
    if (pkg && pkg.offline) fail('ENOTFOUND', 'request to https://registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org');
    fail('E404', `404 Not Found - GET https://registry.npmjs.org/${name} - Not found`);
  }
  const versions = Object.keys(pkg.versions);
  let pick;
  if (!want) pick = [versions[versions.length - 1]];
  else if (/^\d+\.\d+\.\d+$/.test(want)) pick = versions.filter((v) => v === want);
  else if (/^\^(\d+)\./.test(want)) pick = versions.filter((v) => v.split('.')[0] === /^\^(\d+)\./.exec(want)[1]);
  else pick = [];
  if (!pick.length) fail('ETARGET', `No matching version found for ${argv[1]}.`);
  const out = pick.map((v) => ({ name: pkg.answerAs || name, version: v, _npmUser: pkg.versions[v].publisher, ...(pkg.versions[v].deprecated ? { deprecated: pkg.versions[v].deprecated } : {}) }));
  process.stdout.write(JSON.stringify(out.length === 1 ? out[0] : out, null, 2) + '\n');
  process.exit(0);
}

if (argv[0] === 'install') {
  const { name, want } = spec(argv[1]);
  const i = argv.indexOf('--prefix');
  const dir = path.resolve(process.cwd(), argv[i + 1]);
  const pkg = reg[name];
  if (pkg && pkg.installFails) fail(pkg.installFails, 'could not resolve: peer react@"^17" from the-thing@1.0.0');
  process.stdout.write(`fetching ${name}@${want}\n`);
  const at = path.join(dir, 'node_modules', ...name.split('/'));
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name, version: pkg && pkg.installsVersion ? pkg.installsVersion : want }));
  if (argv.includes('--save-exact')) {
    const pj = path.join(dir, 'package.json');
    const cur = fs.existsSync(pj) ? JSON.parse(fs.readFileSync(pj, 'utf8')) : {};
    cur.dependencies = { ...(cur.dependencies || {}), [name]: want };
    fs.writeFileSync(pj, JSON.stringify(cur, null, 2));
  }
  process.stdout.write('\nadded 1 package in 42ms\n');
  process.exit(0);
}
fail('EUSAGE', `unknown command ${argv[0]}`);
