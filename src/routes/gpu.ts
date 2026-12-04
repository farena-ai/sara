// T212 wave 0 (docs/GPU.md): Settings → Models & usage → GPU (remote ComfyUI). Owner only (members get
// 403 from src/household.ts: 'gpu' is not a member route); not on the demo server.
//   GET  /api/gpu                     the host (address, where it came from, last Test, providers), limits, queue
//   GET  /api/gpu/ready?kind=image    gpuReady: { ok, host } or { ok: false, state } (the connect card)
//   PUT  /api/gpu                     { comfyUrl?, providerIds?, maxQueued?, maxMinutes?, dailyMinutes?, pauseWhenBusy?, minFreeVramGb? }
//   POST /api/gpu/test                { url? } Test (kept with its time when it is the saved address)
//   GET  /api/gpu/queue               the queue and its numbers
//   POST /api/gpu/queue/:id/cancel | dismiss | rerun
import type { AppContext } from '../chat.ts';
import { cleanGpuUrl, comfyServerOf, gpuConnectState, gpuHostView, gpuReady, GPU_KINDS, gpuSettings, LIMIT_RANGES, migrateGpuHost, testGpuHost, type GpuKind, type GpuSettings } from '../gpu-host.ts';
import { gpuQueue, GpuQueueError } from '../gpu-queue.ts';
import { HttpError, readJson, send } from '../http.ts';
import type { Settings } from '../settings.ts';
import { mcpVaultKey } from '../tools/mcp.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** Everything the GPU page shows. */
export function gpuView(app: AppContext) {
  migrateGpuHost(app.settings, app.vault);
  const q = gpuQueue(app.settings);
  return { host: gpuHostView(app.settings.get(), app.vault), status: q.status(), jobs: q.list(), connect: gpuConnectState() };
}

/** The checked patch for settings.gpu (throws HttpError on a bad value). */
export function gpuPatch(body: Record<string, unknown>, s: Settings): { next: GpuSettings; urlChanged: boolean } {
  const cur = gpuSettings(s);
  const next: GpuSettings = { ...cur };
  let urlChanged = false;
  if (body.comfyUrl !== undefined) {
    const raw = String(body.comfyUrl ?? '').trim();
    if (!raw) {
      if (cur.comfyUrl) urlChanged = true;
      delete next.comfyUrl;
    } else {
      const url = cleanGpuUrl(raw);
      if (!url) throw new HttpError(400, 'That is not a usable address. Use http:// or https://, the host and the port, with no user name or password.');
      if (url !== cur.comfyUrl) urlChanged = true;
      next.comfyUrl = url;
    }
    if (urlChanged) delete next.lastTest;
  }
  if (body.providerIds !== undefined) {
    if (!Array.isArray(body.providerIds)) throw new HttpError(400, 'Pick the providers from the list.');
    const known = new Set((s.providers ?? []).filter((p) => p.kind === 'openai-compatible').map((p) => p.id));
    next.providerIds = [...new Set(body.providerIds.map(String).filter((id) => known.has(id)))].slice(0, 20);
  }
  for (const k of Object.keys(LIMIT_RANGES) as (keyof typeof LIMIT_RANGES)[]) {
    if (body[k] === undefined) continue;
    const v = Number(body[k]);
    const [min, max] = LIMIT_RANGES[k];
    if (!Number.isFinite(v) || v < min || v > max) throw new HttpError(400, 'Pick a number from {min} to {max}.', { params: { min: String(min), max: String(max) } });
    next[k] = Math.round(v);
  }
  if (body.pauseWhenBusy !== undefined) next.pauseWhenBusy = body.pauseWhenBusy !== false;
  return { next, urlChanged };
}

/**
 * The older places that hold the ComfyUI address follow the new one, so every path agrees: the Alive
 * look's alive.comfyUrl (when it was set) and the comfyui tool server's COMFYUI_URL (it is restarted).
 */
export async function syncComfyAddress(app: Pick<AppContext, 'settings' | 'vault' | 'mcp'>, url: string | undefined): Promise<void> {
  if (!url) return;
  const s = app.settings.get();
  const alive = (s as { alive?: { comfyUrl?: string } }).alive;
  if (alive?.comfyUrl && alive.comfyUrl !== url) app.settings.update({ alive: { ...alive, comfyUrl: url } } as Partial<Settings>);
  const m = comfyServerOf(s);
  if (!m || m.transport === 'http') return;
  let changed = false;
  const key = mcpVaultKey(m.name);
  let sec: { env?: Record<string, string>; headers?: Record<string, string> } = {};
  try {
    sec = JSON.parse(app.vault.get(key) ?? '{}') as typeof sec;
  } catch {
    sec = {};
  }
  if (sec.env?.COMFYUI_URL !== url) {
    app.vault.set(key, JSON.stringify({ ...sec, env: { ...(sec.env ?? {}), COMFYUI_URL: url } }));
    changed = true;
  }
  if (m.env?.COMFYUI_URL && m.env.COMFYUI_URL !== url) {
    app.settings.update({ mcpServers: (s.mcpServers ?? []).map((x) => (x.name === m.name ? ({ ...x, env: { ...((x as { env?: Record<string, string> }).env ?? {}), COMFYUI_URL: url } } as typeof x) : x)) });
    changed = true;
  }
  const cfg = (app.settings.get().mcpServers ?? []).find((x) => x.name === m.name);
  if (changed && cfg && cfg.enabled !== false) await app.mcp?.start(cfg).catch(() => undefined);
}

export function createGpuRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    if (parts[0] !== 'gpu') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    const q = gpuQueue(app.settings);
    if (parts.length === 1 && method === 'GET') return send(res, 200, gpuView(app));
    if (parts.length === 1 && method === 'PUT') {
      const body = await readJson(req);
      migrateGpuHost(app.settings, app.vault);
      const { next, urlChanged } = gpuPatch(body, app.settings.get());
      app.settings.update({ gpu: next } as Partial<Settings>);
      if (urlChanged) await syncComfyAddress(app, next.comfyUrl);
      return send(res, 200, gpuView(app));
    }
    if (parts[1] === 'ready' && parts.length === 2 && method === 'GET') {
      const kind = new URL(req.url ?? '/', 'http://x').searchParams.get('kind') ?? 'image';
      if (!GPU_KINDS.includes(kind as GpuKind)) throw new HttpError(404, 'Not found');
      migrateGpuHost(app.settings, app.vault);
      return send(res, 200, await gpuReady(app.settings, kind as GpuKind, { vault: app.vault }));
    }
    if (parts[1] === 'test' && parts.length === 2 && method === 'POST') {
      const body = await readJson(req);
      migrateGpuHost(app.settings, app.vault);
      const typed = typeof body.url === 'string' && body.url.trim() ? body.url.trim() : undefined;
      return send(res, 200, { test: await testGpuHost(app.settings, { vault: app.vault, ...(typed ? { url: typed } : {}) }), ...gpuView(app) });
    }
    if (parts[1] === 'queue' && parts.length === 2 && method === 'GET') return send(res, 200, { jobs: q.list(), status: q.status() });
    if (parts[1] === 'queue' && parts.length === 4 && method === 'POST') {
      const id = Number(parts[2]);
      if (!Number.isInteger(id) || id <= 0 || !q.get(id)) throw new HttpError(404, 'Not found');
      if (parts[3] === 'cancel') await q.cancel(id);
      else if (parts[3] === 'dismiss') q.dismiss(id);
      else if (parts[3] === 'rerun') {
        try {
          await q.rerun(id);
        } catch (err) {
          if (err instanceof GpuQueueError) throw new HttpError(400, 'This job cannot be started again from here; ask for it again.');
          // Its feature said why (ComfyUI not connected, the picture is gone…), in plain words.
          throw new HttpError(400, (err as Error).message.slice(0, 300));
        }
      } else throw new HttpError(404, 'Not found');
      return send(res, 200, { jobs: q.list(), status: q.status() });
    }
    throw new HttpError(404, 'Not found');
  };
}
