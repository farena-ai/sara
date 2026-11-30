// G7 (T114): sign-in for hosted MCP servers (streamable HTTP), per the MCP authorization spec:
// OAuth 2.1 authorization code with PKCE (S256), Protected Resource Metadata (RFC 9728) found from
// the server's 401 `WWW-Authenticate` (or its well-known address), authorization-server metadata
// (RFC 8414 / OpenID discovery), dynamic client registration (RFC 7591) where the server offers it,
// otherwise the owner's own OAuth app (Client ID, and a secret when the provider needs one), and the
// `resource` indicator (RFC 8707) on every authorization and token request.
// The tokens live in the encrypted vault (`mcp-oauth:<server>`) and are sent only in the
// Authorization header: never in a URL, a log line or an error message. An expired token is renewed
// with its refresh token on its own; a refused renewal means "Sign in" again. Sign out is one call
// (the provider is told when it has a revocation endpoint) and removing the server forgets it all.
import { createHash, randomBytes } from 'node:crypto';
import { BRAND, withBrand } from './identity.ts';
import { en } from './i18n.ts';
import { isLoopbackHost, netFetch } from './net-guard.ts';
import type { Vault } from './vault.ts';

export const mcpOAuthVaultKey = (name: string) => `mcp-oauth:${name}`;
/** Where the provider sends the browser back (Sara's own address + this path). */
export const MCP_OAUTH_CALLBACK = '/api/mcp-oauth/callback';
export const MCP_SIGN_IN_NEEDED = en('This tool server needs you to sign in. Press Sign in on its card (Settings → Other programs).');
export const MCP_NEEDS_CLIENT = en("This server's sign-in does not let apps register themselves. Make an OAuth app at the provider with the callback address shown, then add its Client ID (and secret if it gave you one).");

/** What a 401/403 `WWW-Authenticate: Bearer …` said. */
export interface McpAuthChallenge {
  resourceMetadata?: string;
  scope?: string;
  error?: string;
}

/** The connection's error when the server wants a sign-in (the card then shows Sign in). */
export class McpSignInNeeded extends Error {
  readonly challenge: McpAuthChallenge;
  constructor(challenge: McpAuthChallenge = {}, message: string = MCP_SIGN_IN_NEEDED) {
    super(message);
    this.challenge = challenge;
  }
}

/** Reads the Bearer challenge of a `WWW-Authenticate` header (other schemes are ignored). */
export function parseBearerChallenge(header: string | null | undefined): McpAuthChallenge | undefined {
  if (!header) return undefined;
  const m = /(?:^|,\s*)Bearer\b(.*)$/i.exec(header);
  if (!m) return undefined;
  const out: McpAuthChallenge = {};
  for (const p of m[1].matchAll(/([a-zA-Z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    const v = (p[2] ?? p[3] ?? '').replace(/\\(.)/g, '$1').slice(0, 1000);
    const k = p[1].toLowerCase();
    if (k === 'resource_metadata') out.resourceMetadata = v;
    else if (k === 'scope') out.scope = v;
    else if (k === 'error') out.error = v;
  }
  return out;
}

interface Endpoints {
  authorization: string;
  token: string;
  registration?: string;
  revocation?: string;
}
interface Client {
  id: string;
  secret?: string;
  /** client_secret_post (in the body) or client_secret_basic (header); none for a public client. */
  auth: 'none' | 'post' | 'basic';
  redirect: string;
  /** The owner made this app himself (no dynamic registration at this provider). */
  own: boolean;
}
interface Tokens {
  access: string;
  refresh?: string;
  /** ms since epoch; absent = the provider gave no lifetime. */
  expiresAt?: number;
  scope?: string;
}
interface Saved {
  /** The MCP address this sign-in is for: a changed address needs a new one. */
  url: string;
  resource: string;
  issuer: string;
  endpoints: Endpoints;
  scope?: string;
  issParam?: boolean;
  client?: Client;
  tokens?: Tokens;
}

export interface McpSignInStatus {
  signedIn: boolean;
  /** The owner's own OAuth app is in use (no dynamic registration there). */
  ownClient: boolean;
  expiresAt?: string;
}

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
const PENDING_MS = 10 * 60_000;
const str = (v: unknown, max = 2000): string | undefined => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined);
const noSlash = (s: string) => s.replace(/\/+$/, '');

/** An endpoint Sara may talk to: https, or plain http only on this computer (local test servers). */
export function safeEndpoint(raw: unknown): string | undefined {
  const s = str(raw);
  if (!s) return undefined;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return undefined;
  }
  if (u.username || u.password || u.hash) return undefined;
  if (u.protocol === 'https:' || (u.protocol === 'http:' && isLoopbackHost(u.hostname))) return u.href;
  return undefined;
}

/** The canonical resource address of an MCP server (RFC 8707): no fragment, no trailing slash. */
export function canonicalResource(url: string): string {
  const u = new URL(url);
  u.hash = '';
  return u.pathname === '/' && !u.search ? `${u.protocol}//${u.host}` : noSlash(u.href);
}

export class McpOAuth {
  readonly #vault: Vault;
  readonly #fetch: Fetch;
  readonly #now: () => number;
  readonly #pending = new Map<string, { name: string; verifier: string; at: number; saved: Saved }>();
  readonly #refreshing = new Map<string, Promise<string | undefined>>();
  /** Server names whose sign-in finished (the manager reconnects them). */
  onSignedIn?: (name: string) => void;

  constructor(vault: Vault, opts: { fetch?: Fetch; now?: () => number } = {}) {
    this.#vault = vault;
    this.#fetch = opts.fetch ?? netFetch;
    this.#now = opts.now ?? Date.now;
  }

  #load(name: string): Saved | undefined {
    const raw = this.#vault.get(mcpOAuthVaultKey(name));
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as Saved;
    } catch {
      return undefined;
    }
  }
  #save(name: string, s: Saved): void {
    this.#vault.set(mcpOAuthVaultKey(name), JSON.stringify(s));
  }

  status(name: string, url: string | undefined): McpSignInStatus {
    const s = this.#load(name);
    const mine = s && url && s.url === url ? s : undefined;
    return {
      signedIn: Boolean(mine?.tokens),
      ownClient: Boolean(mine?.client?.own),
      ...(mine?.tokens?.expiresAt ? { expiresAt: new Date(mine.tokens.expiresAt).toISOString() } : {}),
    };
  }

  /** Whether this server has a saved sign-in for its current address (the transport then uses it). */
  has(name: string, url: string): boolean {
    const s = this.#load(name);
    return Boolean(s && s.url === url);
  }

  async #getJson(url: string, signal: AbortSignal): Promise<Json | undefined> {
    try {
      const r = await this.#fetch(url, { headers: { accept: 'application/json' }, signal, redirect: 'error' });
      if (!r.ok) {
        await r.body?.cancel();
        return undefined;
      }
      const j = (await r.json()) as unknown;
      return j && typeof j === 'object' && !Array.isArray(j) ? (j as Json) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Finds who signs this server's users in: its resource metadata, then the authorization server's. */
  async discover(url: string, challenge: McpAuthChallenge = {}, signal: AbortSignal = AbortSignal.timeout(20_000)): Promise<Omit<Saved, 'client' | 'tokens'>> {
    const u = new URL(url);
    const path = noSlash(u.pathname);
    const prmUrls = [safeEndpoint(challenge.resourceMetadata), `${u.origin}/.well-known/oauth-protected-resource${path}`, `${u.origin}/.well-known/oauth-protected-resource`].filter((x, i, a): x is string => Boolean(x) && a.indexOf(x) === i);
    let prm: Json | undefined;
    for (const p of prmUrls) if ((prm = await this.#getJson(p, signal))) break;
    let resource = canonicalResource(url);
    let issuer = u.origin;
    let scope = challenge.scope;
    if (prm) {
      const as = Array.isArray(prm.authorization_servers) ? prm.authorization_servers.map((x) => safeEndpoint(x)).find(Boolean) : undefined;
      if (!as) throw new Error(withBrand(en('The tool server names no sign-in service {brand} can use.')));
      issuer = noSlash(as);
      const declared = str(prm.resource);
      if (declared) {
        // RFC 9728: the metadata must be about this very server (same origin, a prefix of its path).
        let d: URL;
        try {
          d = new URL(declared);
        } catch {
          throw new Error(en("The tool server's sign-in details are not about this address."));
        }
        if (d.origin !== u.origin || !(noSlash(u.pathname) + '/').startsWith(noSlash(d.pathname) + '/')) throw new Error(en("The tool server's sign-in details are not about this address."));
        resource = canonicalResource(declared);
      }
      if (!scope && Array.isArray(prm.scopes_supported)) scope = prm.scopes_supported.filter((x) => typeof x === 'string').join(' ') || undefined;
    }
    const iu = new URL(issuer);
    const ipath = noSlash(iu.pathname);
    const metaUrls = ipath
      ? [`${iu.origin}/.well-known/oauth-authorization-server${ipath}`, `${iu.origin}/.well-known/openid-configuration${ipath}`, `${iu.origin}${ipath}/.well-known/openid-configuration`]
      : [`${iu.origin}/.well-known/oauth-authorization-server`, `${iu.origin}/.well-known/openid-configuration`];
    let meta: Json | undefined;
    for (const m of metaUrls) if ((meta = await this.#getJson(m, signal))) break;
    if (!meta) {
      // 2025-03-26 servers without any metadata: the default endpoints on the server's own origin.
      if (prm) throw new Error(en("The tool server's sign-in service did not describe itself."));
      return { url, resource, issuer, endpoints: { authorization: `${u.origin}/authorize`, token: `${u.origin}/token`, registration: `${u.origin}/register` }, ...(scope ? { scope } : {}) };
    }
    if (str(meta.issuer) && noSlash(String(meta.issuer)) !== issuer) throw new Error(en('The sign-in service answered with another name than the one the tool server gave.'));
    const methods = meta.code_challenge_methods_supported;
    if (!Array.isArray(methods) || !methods.includes('S256')) throw new Error(en('The sign-in service does not support PKCE (S256), which a safe sign-in needs.'));
    const authorization = safeEndpoint(meta.authorization_endpoint);
    const token = safeEndpoint(meta.token_endpoint);
    if (!authorization || !token) throw new Error(en("The sign-in service's addresses are missing or not https."));
    const registration = safeEndpoint(meta.registration_endpoint);
    const revocation = safeEndpoint(meta.revocation_endpoint);
    return {
      url,
      resource,
      issuer,
      endpoints: { authorization, token, ...(registration ? { registration } : {}), ...(revocation ? { revocation } : {}) },
      ...(scope ? { scope } : {}),
      ...(meta.authorization_response_iss_parameter_supported === true ? { issParam: true } : {}),
      ...(Array.isArray(meta.token_endpoint_auth_methods_supported) ? { authMethods: meta.token_endpoint_auth_methods_supported.map(String) } : {}),
    } as Omit<Saved, 'client' | 'tokens'>;
  }

  async #register(registration: string, redirect: string, scope: string | undefined, signal: AbortSignal): Promise<Client> {
    const r = await this.#fetch(registration, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ client_name: BRAND, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(scope ? { scope } : {}) }),
    });
    const j = (await r.json().catch(() => ({}))) as Json;
    const id = str(j.client_id, 500);
    if (!r.ok || !id) throw new Error(`${en('The sign-in service refused to register this app.')} (${str(j.error, 80) ?? r.status})`);
    const secret = str(j.client_secret, 2000);
    const method = str(j.token_endpoint_auth_method);
    return { id, ...(secret ? { secret } : {}), auth: secret ? (method === 'client_secret_basic' ? 'basic' : 'post') : 'none', redirect, own: false };
  }

  /**
   * Starts a sign-in: discovery, a client (registered on the spot, or the owner's own), PKCE and the
   * provider's page to open. `own` is the owner's OAuth app when the provider has no registration.
   */
  async start(name: string, url: string, redirect: string, opts: { challenge?: McpAuthChallenge; own?: { clientId: string; clientSecret?: string } } = {}): Promise<{ url: string }> {
    const signal = AbortSignal.timeout(30_000);
    const before = this.#load(name);
    const found = (await this.discover(url, opts.challenge, signal)) as Saved & { authMethods?: string[] };
    const { authMethods, ...disc } = found;
    let client = before && before.url === url && before.issuer === disc.issuer && before.client?.redirect === redirect ? before.client : undefined;
    const ownId = str(opts.own?.clientId, 500);
    if (ownId) {
      const secret = str(opts.own?.clientSecret, 2000);
      client = { id: ownId, ...(secret ? { secret } : {}), auth: secret ? (authMethods && !authMethods.includes('client_secret_post') && authMethods.includes('client_secret_basic') ? 'basic' : 'post') : 'none', redirect, own: true };
    } else if (client?.own && before?.client?.own) {
      // The owner's app stays until he changes it.
    } else if (!client) {
      if (!disc.endpoints.registration) throw Object.assign(new Error(MCP_NEEDS_CLIENT), { needsClient: true });
      client = await this.#register(disc.endpoints.registration, redirect, disc.scope, signal);
    }
    const saved: Saved = { ...disc, client, ...(before?.url === url && before.tokens ? { tokens: before.tokens } : {}) };
    this.#save(name, saved);
    for (const [k, v] of this.#pending) if (this.#now() - v.at > PENDING_MS) this.#pending.delete(k);
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    this.#pending.set(state, { name, verifier, at: this.#now(), saved });
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: client.id,
      redirect_uri: redirect,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource: saved.resource,
      ...(saved.scope ? { scope: saved.scope } : {}),
    });
    const a = new URL(saved.endpoints.authorization);
    for (const [k, v] of q) a.searchParams.set(k, v);
    return { url: a.href };
  }

  /** This instance started the sign-in with this `state` (the callback finds whose it is). */
  hasPending(state: string): boolean {
    return this.#pending.has(state);
  }

  /** The provider sent the browser back: trade the code (with the PKCE verifier) for tokens. Returns the server name. */
  async finish(state: string, code: string, iss?: string | null): Promise<string> {
    const p = this.#pending.get(state);
    this.#pending.delete(state);
    if (!p || this.#now() - p.at > PENDING_MS) throw new Error(en('That sign-in link expired. Start again from Settings.'));
    const s = p.saved;
    // RFC 9207: when the service names itself in the answer, it must be the one we asked.
    if ((iss || s.issParam) && noSlash(iss ?? '') !== s.issuer) throw new Error(en('The sign-in answer came from another service than the one asked.'));
    if (!code) throw new Error(en('The sign-in service sent no code.'));
    const t = await this.#token(p.name, s, { grant_type: 'authorization_code', code, redirect_uri: s.client!.redirect, code_verifier: p.verifier });
    if (!t) throw new Error(en('The sign-in service refused the sign-in. Try again.'));
    this.onSignedIn?.(p.name);
    return p.name;
  }

  async #token(name: string, s: Saved, body: Record<string, string>): Promise<Tokens | undefined> {
    const c = s.client!;
    const form = new URLSearchParams({ ...body, client_id: c.id, resource: s.resource });
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (c.secret && c.auth === 'basic') headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.id)}:${encodeURIComponent(c.secret)}`).toString('base64')}`;
    else if (c.secret) form.set('client_secret', c.secret);
    let r: Response;
    try {
      r = await this.#fetch(s.endpoints.token, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(20_000), redirect: 'error' });
    } catch {
      throw new Error(en('The sign-in service did not answer. Try again in a moment.'));
    }
    const type = r.headers.get('content-type') ?? '';
    const text = await r.text().catch(() => '');
    let j: Json = {};
    try {
      j = /json/i.test(type) || text.trim().startsWith('{') ? (JSON.parse(text) as Json) : Object.fromEntries(new URLSearchParams(text));
    } catch {
      j = {};
    }
    const access = str(j.access_token, 20_000);
    if (!r.ok || !access) {
      // Only the error code is kept (never the body, which could echo something secret).
      if (body.grant_type === 'refresh_token' && (j.error === 'invalid_grant' || r.status === 400 || r.status === 401)) return undefined;
      throw new Error(`${en('The sign-in service refused the sign-in.')} (${str(j.error, 60)?.replace(/[^\w.-]/g, '') ?? r.status})`);
    }
    if (str(j.token_type) && String(j.token_type).toLowerCase() !== 'bearer') throw new Error(withBrand(en('The sign-in service gave a kind of token {brand} cannot use.')));
    const life = Number(j.expires_in);
    const tokens: Tokens = {
      access,
      ...(str(j.refresh_token, 20_000) ? { refresh: String(j.refresh_token) } : body.refresh_token ? { refresh: body.refresh_token } : {}),
      ...(Number.isFinite(life) && life > 0 ? { expiresAt: this.#now() + Math.max(life - 60, life / 2) * 1000 } : {}),
      ...(str(j.scope) ? { scope: String(j.scope) } : {}),
    };
    // The latest record (a sign-out meanwhile is respected for a renewal), with the new tokens.
    const latest = this.#load(name);
    if (body.grant_type === 'refresh_token' && !latest?.tokens) return undefined;
    this.#save(name, { ...(latest && latest.url === s.url ? latest : s), client: s.client, tokens });
    return tokens;
  }

  /**
   * The access token for a server (renewed first when it ran out, or when `force` after a refusal).
   * Undefined = not signed in (or the renewal was refused: the sign-in is then forgotten).
   */
  async bearer(name: string, url: string, force = false): Promise<string | undefined> {
    const s = this.#load(name);
    if (!s || s.url !== url || !s.tokens || !s.client) return undefined;
    const fresh = !s.tokens.expiresAt || s.tokens.expiresAt > this.#now();
    if (fresh && !force) return s.tokens.access;
    if (!s.tokens.refresh) {
      if (force || !fresh) this.#dropTokens(name);
      return undefined;
    }
    const running = this.#refreshing.get(name);
    if (running) return running;
    const job = (async () => {
      try {
        const t = await this.#token(name, s, { grant_type: 'refresh_token', refresh_token: s.tokens!.refresh! });
        if (!t) this.#dropTokens(name);
        return t?.access;
      } finally {
        this.#refreshing.delete(name);
      }
    })();
    this.#refreshing.set(name, job);
    return job;
  }

  #dropTokens(name: string): void {
    const s = this.#load(name);
    if (!s) return;
    const { tokens: _t, ...rest } = s;
    this.#save(name, rest);
  }

  /** One-click Sign out: the provider is told (when it can be), and the tokens are deleted here. */
  async signOut(name: string): Promise<void> {
    const s = this.#load(name);
    if (!s?.tokens) return;
    this.#dropTokens(name);
    if (!s.endpoints.revocation || !s.client) return;
    for (const [token, hint] of [[s.tokens.refresh, 'refresh_token'], [s.tokens.access, 'access_token']] as const) {
      if (!token) continue;
      const form = new URLSearchParams({ token, token_type_hint: hint, client_id: s.client.id });
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
      if (s.client.secret && s.client.auth === 'basic') headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(s.client.id)}:${encodeURIComponent(s.client.secret)}`).toString('base64')}`;
      else if (s.client.secret) form.set('client_secret', s.client.secret);
      await this.#fetch(s.endpoints.revocation, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(10_000), redirect: 'error' }).then((r) => r.body?.cancel(), () => undefined);
    }
  }

  /** The server was removed: everything about its sign-in goes. */
  forget(name: string): void {
    this.#vault.delete(mcpOAuthVaultKey(name));
    for (const [k, v] of this.#pending) if (v.name === name) this.#pending.delete(k);
  }
}
