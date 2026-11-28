// 3.52 Alive look: the one manual smoke test of Grok Imagine video (not run by tests; costs ~$0.20).
//   node scripts/alive-smoke.ts --companion <id|main> --clip idle --engine xai-lite --seconds 4 --dry-run
// --dry-run prints the exact request it WOULD send (the picture shown by size and hash) and sends nothing.
// Without it: ONE real clip (lite, 720p, her current portrait as first and last frame) into
// <look>/alive-test/ (never the live alive/ folder), then prints the request id, cost and timing.
// Needs the owner's OK before a real run. Data folder: SARA_DATA or --data (default ./data).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isClipId, CLIP_SECONDS } from '../src/alive-clips.ts';
import { xaiClipUsd } from '../src/alive-estimate.ts';
import { motionPrompt, sourceOf } from '../src/alive.ts';
import { XAI_FULL, XAI_LITE, XAI_VIDEO_BASE, xaiCreate, xaiDownload, xaiPoll, xaiVideoBody, XaiVideoError } from '../src/alive-xai.ts';
import { COMPANIONS_DIR } from '../src/companions.ts';
import { xaiImageKey } from '../src/photos.ts';
import { SettingsStore } from '../src/settings.ts';
import { Vault } from '../src/vault.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: o } = parseArgs({
  options: {
    companion: { type: 'string', default: 'main' },
    clip: { type: 'string', default: 'idle' },
    engine: { type: 'string', default: 'xai-lite' },
    seconds: { type: 'string', default: '4' },
    data: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});
const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

const dataDir = resolve(o.data ?? process.env.SARA_DATA ?? join(ROOT, 'data'));
const id = String(o.companion);
if (!/^(main|[a-z0-9-]{1,40})$/.test(id)) fail('Bad --companion.');
const companionDir = id === 'main' ? dataDir : join(dataDir, COMPANIONS_DIR, id);
const lookDir = join(companionDir, 'look');
const clip = String(o.clip);
if (!isClipId(clip)) fail(`--clip must be one of idle, listen, greet, laugh, idle-<mood>.`);
const model = o.engine === 'xai-lite' ? XAI_LITE : o.engine === 'xai-1.5' ? XAI_FULL : fail('--engine must be xai-lite or xai-1.5 (ComfyUI is not part of this smoke).');
const seconds = Math.max(1, Math.min(15, Number(o.seconds) || CLIP_SECONDS[clip as never]));
const src = join(lookDir, sourceOf(clip as never));
if (!existsSync(src)) fail(`No picture at ${src} (does this companion have a custom look?).`);
const img = readFileSync(src);
const ask = { model, prompt: motionPrompt(clip as never), first: img, last: img, seconds, resolution: '720p' as const };
const usd = xaiClipUsd(model, seconds, '720p');

if (o['dry-run']) {
  const shown = (v: unknown) => (typeof v === 'string' && v.startsWith('data:') ? `${v.slice(0, v.indexOf(',') + 1)}<${v.length - v.indexOf(',') - 1} base64 chars of ${src}, sha256 ${createHash('sha256').update(img).digest('hex').slice(0, 16)}>` : v);
  const body = xaiVideoBody(ask);
  const printable = JSON.parse(JSON.stringify(body, (_k, v) => shown(v)));
  console.log(JSON.stringify({ dryRun: true, method: 'POST', url: `${XAI_VIDEO_BASE}/videos/generations`, headers: { authorization: 'Bearer <key: pictures key, else Grok sign-in, else xAI provider key>', 'content-type': 'application/json' }, body: printable, then: `GET ${XAI_VIDEO_BASE}/videos/<request_id> every 4 s, download video.url into ${join(lookDir, 'alive-test')}`, estimatedUsd: usd }, null, 2));
  process.exit(0);
}

const settings = new SettingsStore(dataDir);
const vault = new Vault(dataDir, process.env.SARA_MASTER_KEY);
await vault.ready();
const key = async () =>
  (await xaiImageKey({
    vault,
    xaiProviderKey: () => {
      const p = settings.get().providers.find((x) => /api\.x\.ai/.test(x.baseUrl));
      return p ? vault.get(`provider:${p.id}`) : undefined;
    },
    grokToken: async () => {
      const { Subscriptions } = await import('../src/subscriptions/index.ts');
      return new Subscriptions(vault, dataDir).grokAccessToken().catch(() => undefined);
    },
  })) || undefined;

const t0 = Date.now();
let used = model;
let requestId: string;
try {
  requestId = await xaiCreate({ key }, ask);
} catch (err) {
  // Owner, 2026-11-28: never a pricier model by itself; lite without last_frame instead.
  if (err instanceof XaiVideoError && err.code === 'last-frame') {
    console.log(`${model} refused last_frame (${err.message}); asking again without it (${xaiClipUsd(model, seconds, '720p')} USD).`);
    const { last: _last, ...withoutLast } = ask as typeof ask & { last?: unknown };
    requestId = await xaiCreate({ key }, withoutLast as typeof ask);
  } else throw err;
}
console.log(`request_id ${requestId} (${used}), asked after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (;;) {
  await new Promise((r) => setTimeout(r, 4_000));
  const p = await xaiPoll({ key }, requestId);
  if (p.state === 'pending') {
    process.stdout.write('.');
    continue;
  }
  if (p.state === 'failed') fail(`\nfailed (${p.code}): ${p.reason}`);
  if (p.state === 'done') {
    const bytes = await xaiDownload({ key }, p.url);
    const dir = join(lookDir, 'alive-test');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const out = join(dir, `${clip}-${new Date().toISOString().replace(/[:.]/g, '-')}.mp4`);
    writeFileSync(out, bytes, { mode: 0o600 });
    console.log(`\ndone: ${out} (${(bytes.length / 1024).toFixed(0)} kB, ${p.duration ?? '?'} s of video) after ${((Date.now() - t0) / 1000).toFixed(1)} s; about $${xaiClipUsd(used, seconds, '720p')} (${used}, 720p, built-in price of 2026-11-28)`);
    break;
  }
}
