// T212 group G (C17): language packs (Go, Java, Kotlin, PHP, Python; never Swift) install the way the
// .NET and Rust tools do: through the root updater on a Linux server (the request files, then
// install-devtools.sh --langs in its dry run with DT_FAKE_* facts), with the program installer on
// Windows (a fake computer), by hand in Docker. And the /api/langs routes: the owner only, installs
// behind the approval card. Nothing real is installed. Invented owner: Alex.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { devtoolsDeps, LANG_PACK_IDS, manualLangLines, readLangsRecord } from '../src/devtools.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { langDeps } from '../src/langs/run.ts';
import { cleanPacks, installPacks, packsSummary, packsText, packsView } from '../src/langs/packs.ts';
import { PROGRAMS, programFor } from '../src/prereqs/catalog.ts';
import { PrereqService } from '../src/prereqs/service.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createLangRoutes } from '../src/routes/langs.ts';
import { usePrereqService } from '../src/routes/prereqs.ts';
import { createLangTools, LANG_TOOLS } from '../src/tools/langs.ts';
import { listen, ROOT } from './helpers.ts';
import { buildRig, type BuildRig } from './t208c-rig.ts';

const tmp = mkdtempSync(join(tmpdir(), 'sara-t212g-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fwd = (p: string) => p.replace(/\\/g, '/');
const BASH = (process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'] : ['/bin/bash', '/usr/bin/bash']).find((x) => existsSync(x));
const skip = BASH ? false : 'bash not found';
const bash = (script: string, env: Record<string, string> = {}) => {
  const r = spawnSync(BASH!, ['-c', script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
};

function useDevtools(t: { after: (fn: () => void) => void }, o: Partial<typeof devtoolsDeps>) {
  const saved = { ...devtoolsDeps };
  Object.assign(devtoolsDeps, o);
  t.after(() => Object.assign(devtoolsDeps, saved));
}
/** A Linux server with the root updater (its .path unit) and a status folder. */
function helperServer(t: { after: (fn: () => void) => void }) {
  const d = join(tmp, `h${++n}`);
  mkdirSync(join(d, 'units'), { recursive: true });
  mkdirSync(join(d, 'status'), { recursive: true });
  writeFileSync(join(d, 'units', 'sara-updater.path'), '');
  useDevtools(t, { platform: 'linux', unitDir: join(d, 'units'), statusDir: join(d, 'status'), env: { SARA_INSTANCE: 'sara' }, docker: () => false });
  return { langs: join(d, 'status', 'langs.json') };
}
/** A fake computer: programs are "found" when their file is in `files`; installs add it. */
function fakeComputer(r: BuildRig, platform: 'linux' | 'win32', files: Set<string>) {
  const ran: string[][] = [];
  const svc = new PrereqService({
    platform,
    arch: 'x64',
    env: platform === 'win32' ? { PATH: 'C:\\bin', LOCALAPPDATA: 'C:\\Users\\alex\\AppData\\Local', ProgramFiles: 'C:\\Program Files', USERPROFILE: 'C:\\Users\\alex' } : { PATH: '/usr/bin', HOME: '/home/alex' },
    exists: (f) => files.has(f.toLowerCase()),
    list: () => [],
    version: () => undefined,
    tmpRoot: join(r.dir, 'cache', 'prereqs'),
    setting: () => 'ask',
    runner: async (argv) => {
      ran.push(argv);
      if (argv.includes('PHP.PHP.8.4')) files.add('c:\\bin\\php.exe');
      return { code: 0, out: '' } as never;
    },
  });
  usePrereqService(r.app, svc);
  return ran;
}

test('C17 packs: the five packs (no Swift), the catalog knows PHP and Kotlin, and requests are cleaned', () => {
  assert.deepEqual([...LANG_PACK_IDS], ['go', 'java', 'kotlin', 'php', 'python']);
  assert.ok(PROGRAMS.some((p) => p.id === 'php'));
  assert.ok(PROGRAMS.some((p) => p.id === 'kotlin'));
  assert.deepEqual(['php', 'composer', 'kotlinc'].map((c) => programFor(c)), ['php', 'php', 'kotlin']);
  assert.deepEqual(cleanPacks(['Go', 'php', 'go']), ['go', 'php']);
  assert.deepEqual(cleanPacks('java kotlin'), ['java', 'kotlin']);
  assert.throws(() => cleanPacks(['swift']), /Swift needs a Mac/);
  assert.throws(() => cleanPacks(['cobol']), /Unknown language pack: cobol/);
  assert.throws(() => cleanPacks([]), /Pick a language pack/);
  assert.deepEqual(manualLangLines(['go', 'php'], true), ['SARA_LANG_PACKS="go php" docker compose build', 'docker compose up -d']);
  assert.match(manualLangLines(['go'], false)[0], /install-devtools\.sh --instance \S+ --langs "go"/);
});

test('C17 helper: after the OK the packs go to the root updater; the card shows installing, then the record', async (t) => {
  const r = buildRig(t, { git: false });
  const { langs } = helperServer(t);
  fakeComputer(r, 'linux', new Set(['/usr/bin/javac', '/usr/bin/java']));
  const v = packsView(r.app);
  assert.equal(v.how, 'helper');
  assert.deepEqual(v.packs.map((p) => [p.id, p.state]), [['go', 'missing'], ['java', 'ok'], ['kotlin', 'ok'], ['php', 'missing'], ['python', 'missing']]);
  assert.match(packsSummary(['go', 'php']), /on this server \(in the background/);
  assert.equal(existsSync(join(r.dir, 'update-request')), false, 'nothing before the OK');
  assert.match(await installPacks(r.app, ['go', 'php']), /installing on the server in the background/);
  assert.equal(readFileSync(join(r.dir, 'devtools-langs'), 'utf8'), 'go php\n');
  assert.equal(readFileSync(join(r.dir, 'update-request'), 'utf8'), 'langs\n');
  await assert.rejects(installPacks(r.app, ['python']), /being handled on this server/);
  writeFileSync(langs, JSON.stringify({ state: 'running', via: 'doctor', message: '', at: r.app.now().toISOString(), packs: {} }));
  assert.deepEqual(packsView(r.app).packs.filter((p) => p.state === 'installing').map((p) => p.id), ['go', 'php']);
  writeFileSync(langs, JSON.stringify({ state: 'partial', via: 'doctor', message: '', at: r.app.now().toISOString(), packs: { go: { state: 'installed', version: '1.22' }, php: { state: 'failed', note: 'Not available from apt-get here: composer' }, evil: { state: 'installed' } } }));
  const rec = readLangsRecord(r.app.now())!;
  assert.deepEqual(Object.keys(rec.packs), ['go', 'php']);
  const after = packsView(r.app);
  assert.equal(after.packs.find((p) => p.id === 'php')?.note, 'Not available from apt-get here: composer');
  assert.match(packsText(after), /Swift is not offered/);
});

test('C17 Windows: the program installer installs each pack program after the OK; Docker gets the lines', async (t) => {
  const r = buildRig(t, { git: false });
  useDevtools(t, { platform: 'win32' });
  const ran = fakeComputer(r, 'win32', new Set(['c:\\users\\alex\\appdata\\local\\microsoft\\windowsapps\\winget.exe']));
  const v = packsView(r.app);
  assert.equal(v.how, 'programs');
  assert.equal(v.packs.find((p) => p.id === 'php')?.state, 'missing');
  const out = await installPacks(r.app, ['php']);
  assert.match(out, /PHP.*installed/);
  assert.ok(ran.some((a) => a.includes('PHP.PHP.8.4')), JSON.stringify(ran));
  assert.equal(packsView(r.app).packs.find((p) => p.id === 'php')?.state, 'ok');
  useDevtools(t, { platform: 'linux', unitDir: join(tmp, 'none'), docker: () => true });
  const m = packsView(r.app);
  assert.equal(m.how, 'manual');
  assert.match(m.lines?.[0] ?? '', /^SARA_LANG_PACKS="go java kotlin python" docker compose build$/);
  assert.match(await installPacks(r.app, ['go']), /installs language packs by hand/);
});

test('C17 scripts: install-devtools.sh --langs installs only the known packs (dry run), the request parses', { skip }, () => {
  for (const f of ['deploy/install-devtools.sh', 'deploy/lib-devtools.sh', 'deploy/sara']) assert.equal(bash(`bash -n ${f}`).code, 0, f);
  const d = join(tmp, `s${++n}`);
  mkdirSync(d, { recursive: true });
  const env = { DT_DRY: '1', DT_TRACE: fwd(join(d, 'trace')), DT_FAKE_PM: 'apt-get', DT_FAKE_FREE_KB: '40000000', DT_FAKE_PKGS: '', DT_FAKE_ARCH: 'x86_64', DT_FAKE_GO: 'none', DT_FAKE_JAVA: '21.0.5', DT_FAKE_KOTLIN: 'none', DT_FAKE_PHP: 'none', DT_FAKE_PYTHON: '3.12.3', DT_FAKE_SNAP: 'none', DT_STATUS_FILE: fwd(join(d, 'u', 'devtools.json')), DT_ENV_FILE: fwd(join(d, 'sara.env')), DT_HOME: '/var/lib/sara', DT_APP_DIR: fwd(ROOT), DT_NODE: '/opt/node' };
  const r = bash('bash deploy/install-devtools.sh --via doctor --langs "go php java swift; rm -rf /"', env);
  assert.equal(r.code, 0, r.err);
  const trace = readFileSync(join(d, 'trace'), 'utf8');
  assert.match(trace, /apt-get install -y -qq --no-install-recommends golang-go/);
  assert.match(trace, /php-cli/);
  assert.doesNotMatch(trace, /swift|rm -rf/);
  assert.doesNotMatch(trace, /default-jdk/, 'Java is there already');
  const st = JSON.parse(readFileSync(join(d, 'u', 'langs.json'), 'utf8'));
  assert.equal(st.via, 'doctor');
  assert.deepEqual([st.packs.go.state, st.packs.php.state, st.packs.java.state, st.packs.java.version], ['installed', 'installed', 'present', '21.0.5']);
  assert.equal(st.packs.swift, undefined);
  const bg = bash('bash deploy/install-devtools.sh --via doctor --background --langs go', env);
  assert.match(bg.out, /would start in the background: .* --langs go/);
  assert.match(readFileSync(join(ROOT, 'deploy', 'sara'), 'utf8'), /langs\)\n\s+lf="\$DATA_DIR\/devtools-langs"/);
});

async function serve(t: { after: (fn: () => void) => void }, r: BuildRig, opts: { member?: boolean; demo?: boolean } = {}) {
  const cards: { name: string; summary: string; run: () => Promise<string> }[] = [];
  const ctx = { app: r.app, opts, active: new Map(), requestApproval: (_c: string, name: string, summary: string, _a: unknown, run: () => Promise<string>) => cards.push({ name, summary, run }) } as unknown as RouteCtx;
  const handler = createLangRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message, ...(err instanceof HttpError ? err.extra : {}) }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  return { call, cards };
}

test('C10, C17-C19 routes and tools: the owner sees the panel, saves limits, gets approval cards; members and the demo are refused', async (t) => {
  const r = buildRig(t, { git: false });
  const { langs } = helperServer(t);
  fakeComputer(r, 'linux', new Set(['/usr/bin/python3']));
  const saved = { ...langDeps };
  langDeps.which = () => undefined;
  langDeps.exists = () => false;
  langDeps.platform = 'linux';
  t.after(() => Object.assign(langDeps, saved));
  writeFileSync(join(r.wsDir, 'analysis.ipynb'), JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }));
  const { call, cards } = await serve(t, r);
  const panel = await call(`/langs/${r.shop}`);
  assert.equal(panel.status, 200);
  assert.ok(panel.json.stacks.includes('notebook'));
  assert.deepEqual(panel.json.notebooks.files, ['analysis.ipynb']);
  assert.deepEqual([panel.json.emulator.code, panel.json.tauriMobile.code, panel.json.notebooks.kernels.jupyter], ['off', 'missing', false]);
  assert.match(panel.json.emulatorLines.avd, /^avdmanager create avd/);
  const lim = await call('/langs/limits', 'PUT', { emulator: true, kernelMinutes: 5 });
  assert.deepEqual([lim.status, lim.json.emulator, lim.json.kernelMinutes, lim.json.cores], [200, true, 5, 2]);
  assert.equal((await call('/langs/limits', 'PUT', { cores: 50 })).status, 400);
  assert.equal((await call(`/langs/${r.shop}/packs`, 'POST', { packs: ['swift'] })).status, 400);
  const pk = await call(`/langs/${r.shop}/packs`, 'POST', { packs: ['go'] });
  assert.equal(pk.status, 200);
  assert.equal(cards.at(-1)?.name, 'langs_packs');
  assert.equal(existsSync(join(r.dir, 'update-request')), false, 'nothing before the OK');
  await cards.at(-1)!.run();
  assert.equal(readFileSync(join(r.dir, 'update-request'), 'utf8'), 'langs\n');
  assert.ok(existsSync(join(r.dir, 'devtools-langs')) && !existsSync(langs));
  const jp = await call(`/langs/${r.shop}/jupyter`, 'POST', {});
  assert.equal(jp.status, 200);
  assert.equal(cards.at(-1)?.name, 'langs_jupyter');
  assert.equal((await call(`/langs/${r.shop}/emulator`, 'POST', {})).status, 409, 'no SDK here');
  assert.equal((await call(`/langs/${r.doc}/wow/lint`, 'POST', {})).status, 409, 'no workspace');
  assert.equal((await call('/langs/x')).status, 400);
  const before = cards.length;
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, r, o);
    for (const [path, method] of [[`/langs/${r.shop}`, 'GET'], ['/langs/limits', 'PUT'], [`/langs/${r.shop}/packs`, 'POST'], [`/langs/${r.shop}/emulator`, 'POST'], [`/langs/${r.shop}/notebooks/run`, 'POST'], [`/langs/${r.shop}/godot/export`, 'POST']] as const) {
      const res = await other.call(path, method, method === 'GET' ? undefined : { emulator: false, packs: ['go'] });
      assert.equal(res.status, 403, `${JSON.stringify(o)} ${method} ${path}`);
      assert.equal(res.json.ownerOnly, true);
    }
    assert.equal(other.cards.length, 0);
  }
  assert.equal(cards.length, before);
  assert.equal(r.app.settings.get().langs?.emulator, true, 'unchanged by them');
  // Her tools: four, owner only, the runs and installs ask first.
  const tools = createLangTools(() => r.app);
  assert.deepEqual(tools.map((x) => x.spec.name), [...LANG_TOOLS]);
  const [phone, pack, game, nb] = tools;
  assert.equal(phone.asksFirst?.({ action: 'start' }), true);
  assert.equal(phone.asksFirst?.({ action: 'status' }), false);
  assert.equal(pack.asksFirst?.({ action: 'install' }), true);
  assert.equal(game.asksFirst?.({ action: 'godot_export' }), true);
  assert.equal(game.asksFirst?.({ action: 'wow_lint' }), false);
  assert.equal(nb.asksFirst?.({ action: 'run' }), true);
  assert.equal(nb.asksFirst?.({ action: 'install_jupyter' }), true);
  const feature = FEATURES.find((f) => f.id === 'langs')!;
  assert.deepEqual(feature.tools, [...LANG_TOOLS]);
  assert.ok(LANG_TOOLS.every((x) => featureTools().includes(x)));
  const main = readFileSync(join(ROOT, 'src', 'main.ts'), 'utf8');
  assert.match(main, /createLangTools\(/);
  assert.match(main, /stopEmulator\(\)/);
});
