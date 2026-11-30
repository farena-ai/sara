// G1 (docs/ROADMAP_AFTER_3.42.md): look_at renders a workspace .html or .svg file in her testing
// browser (src/browser.ts) and hands her the screenshot, like browser_screenshot. Nothing has to
// run: the page is served to that browser alone, from the workspace, through the DevTools Fetch
// domain at a one-time address (http://sara-preview.test/look/<token>/<path>), so its relative
// stylesheets, scripts and pictures load too. Everything else the page asks for goes through the
// browser's network guard as always (previews only; the web only when web access is allowed).
import { randomBytes } from 'node:crypto';
import { readFile, stat } from './workspace-fs.ts';
import { extname, relative } from 'node:path';
import { PREVIEW_HOST } from '../browser-guard.ts';
import type { CdpEvent } from '../cdp.ts';
import type { AppContext } from '../chat.ts';
import { viewportFor } from './browser.ts';
import { str, ToolError, type Tool, type ToolContext } from './types.ts';
import { displayPath, resolveInside } from './workspace.ts';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const MAX_SERVED = 20 * 1024 * 1024;
const PAGES = new Set(['.html', '.htm', '.xhtml', '.svg']);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.xhtml': 'application/xhtml+xml', '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

const errorsLine = (errors: string[]) => (errors.length ? `\nPage problems: ${errors.slice(0, 6).join(' | ')}${errors.length > 6 ? ` (+${errors.length - 6} more)` : ''}` : '');

/** The workspace file a look address asks for (undefined: not one, or outside the workspace). */
export function lookTarget(workspaceDir: string, base: string, url: string): string | undefined {
  if (!url.startsWith(base)) return undefined;
  let rel: string;
  try {
    rel = decodeURIComponent(url.slice(base.length).split(/[?#]/)[0]);
  } catch {
    return undefined;
  }
  if (!rel || rel.includes('\0')) return undefined;
  try {
    return resolveInside(workspaceDir, rel);
  } catch {
    return undefined;
  }
}

export function createLookAt(app: AppContext): Tool {
  return {
    defaultPermission: 'auto',
    interruptible: true,
    changes: false,
    spec: {
      name: 'look_at',
      description:
        'See how a workspace .html or .svg file looks: renders it in your testing browser (its relative CSS, scripts and pictures load from the workspace) and gives you the screenshot (described for you if your model can’t see pictures). No server needed. For an app that runs, use preview_start and browser_open.',
      parameters: obj(
        {
          path: { type: 'string', description: 'A .html, .htm or .svg file in the workspace' },
          width: { type: 'string', description: '"desktop" (1280), "phone" (390) or pixels, e.g. "768"' },
          full_page: { type: 'boolean', description: 'The whole page, not just the window' },
        },
        ['path'],
      ),
    },
    isAvailable: () => Boolean(app.browsers && app.previews && app.browsers.status().found),
    summarize: (a) => `look at ${String(a.path)}${a.width ? ` at ${String(a.width)} width` : ''}`,
    async run(args, ctx) {
      const file = resolveInside(ctx.workspaceDir, str(args, 'path'));
      const shown = displayPath(ctx.workspaceDir, file);
      if (!PAGES.has(extname(file).toLowerCase())) throw new ToolError('look_at shows .html, .htm and .svg files. For a picture, use read_file; for a running app, preview_start and browser_open.');
      const s0 = await stat(file).catch(() => undefined);
      if (!s0?.isFile()) throw new ToolError(`File not found: ${shown}`);
      const v = viewportFor(args.width);
      const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
      if (!conv) throw new ToolError('No conversation for this.');
      if (!app.browsers) throw new ToolError('The testing browser is not available here.');
      let s;
      try {
        s = await app.browsers.session(conv.id, ctx.webAllowed === true);
      } catch (err) {
        throw new ToolError((err as Error).message);
      }
      const session = s;
      const base = `http://${PREVIEW_HOST}/look/${randomBytes(12).toString('hex')}/`;
      const rel = relative(ctx.workspaceDir, file).split(/[\\/]/).map(encodeURIComponent).join('/');
      const serve = async (ev: CdpEvent): Promise<void> => {
        if (ev.sessionId !== session.sessionId || ev.method !== 'Fetch.requestPaused') return;
        const requestId = String(ev.params.requestId ?? '');
        const url = String((ev.params.request as { url?: string } | undefined)?.url ?? '');
        const target = lookTarget(ctx.workspaceDir, base, url);
        if (!url.startsWith(base)) return void session.cdp.send('Fetch.continueRequest', { requestId }, session.sessionId).catch(() => {});
        const st = target ? await stat(target).catch(() => undefined) : undefined;
        const body = st?.isFile() && st.size <= MAX_SERVED ? await readFile(target!).catch(() => undefined) : undefined;
        const headers = [{ name: 'Content-Type', value: body ? (TYPES[extname(target!).toLowerCase()] ?? 'application/octet-stream') : 'text/plain; charset=utf-8' }, { name: 'Cache-Control', value: 'no-store' }];
        await session.cdp
          .send('Fetch.fulfillRequest', { requestId, responseCode: body ? 200 : 404, responseHeaders: headers, body: (body ?? Buffer.from('Not in the workspace.')).toString('base64') }, session.sessionId)
          .catch(() => {});
      };
      const off = session.cdp.on((ev) => void serve(ev));
      let shot: { data: string; mime: string; width: number; height: number };
      let title = '';
      try {
        await session.cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${base}*` }] }, session.sessionId);
        const r = await session.open(base + rel);
        if (r.error) throw new ToolError(`The page didn't open: ${r.error}`);
        title = r.title;
        shot = await session.screenshot(v, args.full_page === true);
      } catch (err) {
        if (err instanceof ToolError) throw err;
        throw new ToolError((err as Error).message);
      } finally {
        off();
        await session.cdp.send('Fetch.disable', {}, session.sessionId).catch(() => {});
      }
      const what = `${shown} rendered at ${v.mobile ? 'phone' : 'desktop'} width (${shot.width}×${shot.height})${title ? `, title "${title}"` : ''}.`;
      return `${what} ${await hand(app, ctx, shot)}${errorsLine(session.errors)}`;
    },
  };
}

/** The screenshot to her model (or its description), and on her reply for the owner. */
async function hand(app: AppContext, ctx: ToolContext, shot: { data: string; mime: string }): Promise<string> {
  const up = app.uploads?.save(`data:${shot.mime};base64,${shot.data}`);
  if (up) ctx.attachProof?.(up.id);
  const owner = up ? " It's attached to your reply for the owner." : '';
  if (up && ctx.canSee !== false && ctx.showModel) {
    ctx.showModel(up.id);
    return `It's attached for you to look at.${owner}`;
  }
  const described = await ctx.describeImage?.({ mime: shot.mime, data: shot.data }).catch(() => undefined);
  if (described) return `Your model can't see pictures, so the picture model described it:\n${described}${owner}`;
  return `Your model can't see pictures and no picture model is set (Settings → Which model does what → Vision), so you can't check how it looks; say so honestly.${owner}`;
}
