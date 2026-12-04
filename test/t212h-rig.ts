// T212 H (docs/VISUAL.md): shared pieces of the t212h tests. Generated pictures (no photo of anyone),
// a fake ComfyUI GPU host, GPU gates (ready over the fake host, or none) and a test app with a Library.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GpuReady } from '../src/gpu-host.ts';
import type { GpuGate, GpuRunSpec, GpuSlot } from '../src/gpu-queue.ts';
import { LibraryStore } from '../src/library/store.ts';
import type { Rgba } from '../src/visual/pixels.ts';
import { listen, makeApp, readBody, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A generated "photo": soft sky, ground, a few shapes and fine texture (so it has edges to be sharp). */
export function scene(w = 320, h = 240, o: { seed?: number; dark?: number; horizon?: number } = {}): Rgba {
  const px = new Uint8Array(w * h * 4);
  let s = o.seed ?? 7;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const horizon = o.horizon ?? 0.55;
  const dark = o.dark ?? 1;
  const boxes = Array.from({ length: 6 }, () => ({ x: rnd() * w * 0.8, y: rnd() * h * 0.8, w: 20 + rnd() * 60, h: 20 + rnd() * 50, c: [rnd() * 255, rnd() * 255, rnd() * 255] }));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c = y < h * horizon ? [120 + (y / h) * 80, 170 + (y / h) * 40, 235] : [70, 120 + ((x * 7 + y * 3) % 13) * 4, 60];
      for (const b of boxes) if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) c = b.c;
      const grain = ((x * 31 + y * 17) % 7) * 2 - 6;
      px[i] = Math.max(0, Math.min(255, (c[0] + grain) * dark));
      px[i + 1] = Math.max(0, Math.min(255, (c[1] + grain) * dark));
      px[i + 2] = Math.max(0, Math.min(255, (c[2] + grain) * dark));
      px[i + 3] = 255;
    }
  return { w, h, px };
}

/** A box blur of radius r (a soft, out-of-focus copy). */
export function blur(img: Rgba, r = 4): Rgba {
  const { w, h, px } = img;
  const out = new Uint8Array(px.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      let n = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          const j = (yy * w + xx) * 4;
          sum[0] += px[j];
          sum[1] += px[j + 1];
          sum[2] += px[j + 2];
          n++;
        }
      const i = (y * w + x) * 4;
      out[i] = sum[0] / n;
      out[i + 1] = sum[1] / n;
      out[i + 2] = sum[2] / n;
      out[i + 3] = 255;
    }
  return { w, h, px: out };
}

/** A test app with a Library (invented owner: Alex). */
export function visualApp(t: { after: (fn: () => void) => void }, now = '2026-12-04T10:00:00Z'): { app: TestApp; dir: string; clock: { now: Date } } {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(now) };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' } as never);
  (app as Any).library = new LibraryStore(app.store.db, dir, () => clock.now);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, dir, clock };
}

/** A fake ComfyUI on the GPU host: object_info, uploads, prompts, history and /view of the given files. */
export async function fakeComfy(t: { after: (fn: () => void) => void }, info: Record<string, unknown>, outputs: { key: string; filename: string; body: Buffer }[]) {
  const st = { prompts: [] as Any[], uploads: 0, views: [] as string[] };
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (u.pathname === '/object_info') return send(200, info);
    if (u.pathname === '/prompt') {
      st.prompts.push(JSON.parse(await readBody(req)).prompt);
      return send(200, { prompt_id: `p${st.prompts.length}` });
    }
    if (u.pathname === '/upload/image') {
      await readBody(req);
      st.uploads++;
      return send(200, { name: 'in.png', subfolder: 'sara' });
    }
    if (u.pathname.startsWith('/history/')) {
      const id = u.pathname.split('/').pop()!;
      return send(200, { [id]: { status: { status_str: 'success', completed: true }, outputs: Object.fromEntries(outputs.map((o, i) => [String(20 + i), { [o.key]: [{ filename: o.filename, subfolder: '', type: 'output' }] }])) } });
    }
    if (u.pathname === '/view') {
      const f = outputs.find((o) => o.filename === u.searchParams.get('filename'));
      st.views.push(String(u.searchParams.get('filename')));
      if (!f) return send(404, {});
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end(f.body);
    }
    send(404, {});
  });
  t.after(() => server.close());
  return { url, st };
}

/** A GPU gate over a fake host: always ready, one turn per run (the specs are recorded). */
export function fakeGate(url: string): GpuGate & { specs: GpuRunSpec[] } {
  const specs: GpuRunSpec[] = [];
  return {
    specs,
    ready: async () => ({ ok: true, host: { type: 'comfyui', url } }) as GpuReady,
    run: async (spec, fn) => {
      specs.push(spec);
      const ac = new AbortController();
      return fn({ id: specs.length, host: url, signal: ac.signal, setPromptId: () => undefined, timedOut: false } as GpuSlot);
    },
    acquire: async () => {
      throw new Error('not used');
    },
    release: () => undefined,
  };
}

/** No GPU host: the connect state; nothing may run. */
export const noGpu: GpuGate = { ready: async () => ({ ok: false, state: { state: 'connect', title: 'Connect a GPU (remote ComfyUI)', why: 'none', message: 'No GPU host is connected.', steps: [], settingsPage: 'models-gpu' } }) as GpuReady, run: async () => assert.fail('nothing runs without a GPU host'), acquire: async () => assert.fail(''), release: () => undefined };

/**
 * ComfyUI's node list for a workflow (every node it uses installed, every input known): `lists` gives the
 * choices of list inputs (models), LoadImage takes uploads.
 */
export function infoFor(wf: Record<string, { class_type: string; inputs: Record<string, unknown> }>, lists: Record<string, string[]> = {}): Record<string, unknown> {
  const info: Record<string, Any> = {};
  for (const n of Object.values(wf)) {
    const required: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n.inputs)) {
      if (Array.isArray(v)) required[k] = ['*'];
      else if (lists[k]) required[k] = [lists[k]];
      else if (n.class_type === 'LoadImage' && k === 'image') required[k] = [['example.png'], { image_upload: true }];
      else required[k] = [typeof v === 'number' ? (Number.isInteger(v) ? 'INT' : 'FLOAT') : typeof v === 'boolean' ? 'BOOLEAN' : 'STRING', {}];
    }
    info[n.class_type] = { input: { required }, output: ['*', '*', '*', '*'], ...(/^Save/.test(n.class_type) ? { output_node: true } : {}) };
  }
  return info;
}
