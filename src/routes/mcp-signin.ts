// G7 (T114): Sign in / Sign out for hosted MCP servers (src/mcp-oauth.ts), on each server's card in
// Settings → Other programs. POST /api/mcp/<name>/signin gives the provider's page to open (or says
// the owner's own OAuth app is needed, with the callback address to give it); DELETE signs out. The
// provider sends the browser back to /api/mcp-oauth/callback, which only the one-time `state` opens.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readJson, SECURITY_HEADERS } from '../http.ts';
import { MCP_OAUTH_CALLBACK, type McpOAuth } from '../mcp-oauth.ts';
import type { McpManager, McpServerConfig } from '../tools/mcp.ts';

/** What a server's card shows about its sign-in (nothing for stdio servers or a saved key). */
export function mcpSignInView(mcp: McpManager | undefined, cfg: McpServerConfig, headerKeys: string[]): Record<string, unknown> {
  const oauth = mcp?.oauth;
  if (!oauth || cfg.transport !== 'http' || !cfg.url || headerKeys.some((h) => h.toLowerCase() === 'authorization')) return {};
  const st = oauth.status(cfg.name, cfg.url);
  const needed = Boolean(mcp?.get(cfg.name)?.signIn);
  if (!st.signedIn && !needed) return {};
  return { signIn: { signedIn: st.signedIn && !needed, needed, ownClient: st.ownClient, ...(st.expiresAt ? { expiresAt: st.expiresAt } : {}) } };
}

/** The address the provider sends the browser back to (this Sara, as the browser reached her). */
export function mcpRedirect(req: IncomingMessage, trustProxy?: unknown): string {
  const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : `${Boolean(trustProxy) && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
  return `${origin}${MCP_OAUTH_CALLBACK}`;
}

/**
 * /api/mcp/<name>/signin. POST → { url } to open (body: clientId, clientSecret for the owner's own
 * app); DELETE → signed out and reconnected.
 */
export async function mcpSignInRoute(mcp: McpManager | undefined, cfg: McpServerConfig | undefined, req: IncomingMessage, method: string, redirect: string): Promise<{ url: string; redirect: string } | 'signed-out'> {
  const oauth = mcp?.oauth;
  if (!oauth || !cfg) throw new HttpError(404, 'MCP server not found');
  if (cfg.transport !== 'http' || !cfg.url) throw new HttpError(400, 'Only tool servers reached by an address (HTTP) have a sign-in.');
  if (method === 'DELETE') {
    await oauth.signOut(cfg.name);
    await mcp.start(cfg);
    return 'signed-out';
  }
  if (method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const body = (await readJson(req).catch(() => ({}))) as Record<string, unknown>;
  const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
  const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
  try {
    const challenge = mcp.get(cfg.name)?.signIn;
    const r = await oauth.start(cfg.name, cfg.url, redirect, { ...(challenge ? { challenge } : {}), ...(clientId ? { own: { clientId, ...(clientSecret ? { clientSecret } : {}) } } : {}) });
    return { url: r.url, redirect };
  } catch (err) {
    const e = err as Error & { needsClient?: boolean };
    throw new HttpError(400, e.message, { ...(e.needsClient ? { needsClient: true, redirect } : {}) });
  }
}

/** The provider's way back: finishes the sign-in and sends the browser to the app. */
export async function mcpOAuthCallback(oauths: (McpOAuth | undefined)[], req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  let result = 'connected';
  const error = url.searchParams.get('error');
  if (error) result = error === 'access_denied' ? 'refused' : 'failed';
  else {
    const state = url.searchParams.get('state') ?? '';
    const whose = oauths.find((o) => o?.hasPending(state));
    try {
      if (!whose) throw new Error('unknown sign-in');
      await whose.finish(state, url.searchParams.get('code') ?? '', url.searchParams.get('iss'));
    } catch (err) {
      result = 'failed';
      // The reason only (never the code, the state or a token).
      console.warn(`mcp sign-in: ${(err as Error).message.slice(0, 200)}`);
    }
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS });
  res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/#mcp-signin=${result}"><title>Sign-in</title><p>Back to the app… <a href="/#mcp-signin=${result}">continue</a></p>`);
}
