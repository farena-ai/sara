// G11 test double for the `docker` CLI: enough of version, pull, container inspect, rm, run and logs
// for src/search-local.ts. State (pulled images, the running container, every argv) is a JSON file
// named by FAKE_DOCKER_STATE. `run` starts a small SearXNG stand-in (fake-searxng-T118.mjs) on the
// published 127.0.0.1 port; `rm -f` stops it. FAKE_DOCKER_MODE=stopped makes `version` fail like a
// Docker whose service isn't running.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stateFile = process.env.FAKE_DOCKER_STATE;
const load = () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { calls: [], images: [], container: null });
const st = load();
const args = process.argv.slice(2);
st.calls.push(args);
const save = () => writeFileSync(stateFile, JSON.stringify(st));
const out = (s, code = 0) => {
  save();
  if (s) process.stdout.write(s + '\n');
  process.exit(code);
};
const err = (s, code = 1) => {
  save();
  process.stderr.write(s + '\n');
  process.exit(code);
};

const [cmd, ...rest] = args;
if (cmd === 'version') {
  if (process.env.FAKE_DOCKER_MODE === 'stopped') err('Cannot connect to the Docker daemon. Is the docker daemon running?');
  out('27.3.1');
}
if (cmd === 'pull') {
  if (process.env.FAKE_DOCKER_MODE === 'nopull') err('Error response from daemon: pull access denied');
  st.images.push(rest[0]);
  out(`${rest[0]}: Pulled`);
}
if (cmd === 'container' && rest[0] === 'inspect') {
  if (!st.container) err('Error: No such container: sara-searxng');
  out(st.container.running ? 'true' : 'false');
}
if (cmd === 'rm') {
  if (st.container?.pid) {
    try {
      process.kill(st.container.pid);
    } catch {
      /* gone already */
    }
  }
  st.container = null;
  out('sara-searxng');
}
if (cmd === 'logs') out('fake logs');
if (cmd === 'run') {
  const image = args.at(-1);
  if (!st.images.includes(image)) err(`Unable to find image '${image}' locally`, 125);
  const pub = rest[rest.indexOf('--publish') + 1];
  const m = /^127\.0\.0\.1:(\d+):8080$/.exec(pub ?? '');
  if (!m) err('the fake only publishes on 127.0.0.1');
  const mount = rest[rest.indexOf('--mount') + 1];
  const src = /source=([^,]+),target=\/etc\/searxng/.exec(mount)?.[1];
  const settings = src && existsSync(join(src, 'settings.yml')) ? readFileSync(join(src, 'settings.yml'), 'utf8') : '';
  const json = /- json/.test(settings);
  const child = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'fake-searxng-T118.mjs'), m[1], json ? 'json' : 'html'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  st.container = { running: true, pid: child.pid, port: Number(m[1]), image };
  out('0123456789abcdef');
}
err(`fake docker: ${cmd} not handled`, 2);
