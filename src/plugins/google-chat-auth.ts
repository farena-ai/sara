// G14: the check Sara runs on every call Google Chat makes to a Google Chat bridge hook, before the
// plugin sees a byte. Written from Google's public rules for Chat apps on an HTTP endpoint with the
// "Project Number" audience (no Google library): `Authorization: Bearer <JWT>`, RS256 only, signed by a
// key of chat@system.gserviceaccount.com (its JWKS at googleapis.com), issuer that same account,
// audience = the owner's Google Cloud project number, exp/iat within 5 minutes. The Bot Framework
// check's rules are kept (src/plugins/botframework-auth.ts): HTTPS or loopback only, a size cap, keys
// cached for their max-age, an unseen kid forces one refetch at most every 30 s. Answers carry a reason
// only, never a token or a claim.
import { createPublicKey, verify, type JsonWebKey, type KeyObject } from 'node:crypto';
import { issuerAllowed } from '../business/oidc.ts';
import { privateLocalOn } from '../net-guard.ts';

export const GC_ISSUER = 'chat@system.gserviceaccount.com';
export const GC_JWKS = `https://www.googleapis.com/service_accounts/v1/jwk/${GC_ISSUER}`;
const SKEW_S = 300;
const MAX_BYTES = 262_144;
const TIMEOUT_MS = 10_000;
const REFETCH_COOLDOWN_MS = 30_000;

export interface GoogleChatAuthOptions {
  /** Tests only: a loopback stand-in for Google's key list. */
  jwksUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export type GcVerdict = { ok: true } | { ok: false; why: string };

/** A Google Cloud project number: digits only (it is the audience, not a secret). */
export const projectNumberOk = (v: unknown): v is string => typeof v === 'string' && /^\d{6,20}$/.test(v.trim());

export class GoogleChatAuth {
  readonly #jwksUrl: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #keys = new Map<string, KeyObject>();
  #keysUntil = 0;
  #lastForced = -Infinity;

  constructor(o: GoogleChatAuthOptions = {}) {
    this.#jwksUrl = o.jwksUrl ?? GC_JWKS;
    this.#fetch = o.fetch ?? globalThis.fetch;
    this.#now = o.now ?? Date.now;
  }

  async #loadKeys(): Promise<void> {
    if (!issuerAllowed(this.#jwksUrl)) throw new Error('an address that is not https');
    const res = await this.#fetch(this.#jwksUrl, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader)
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) {
          await reader.cancel();
          throw new Error('too big');
        }
        chunks.push(value);
      }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      body = undefined;
    }
    const keys = (body as { keys?: unknown } | undefined)?.keys;
    if (res.status !== 200 || !Array.isArray(keys)) throw new Error('no keys');
    const next = new Map<string, KeyObject>();
    for (const jwk of keys.slice(0, 100) as Record<string, unknown>[]) {
      if (!jwk || typeof jwk.kid !== 'string' || jwk.kty !== 'RSA' || (jwk.use !== undefined && jwk.use !== 'sig') || (jwk.alg !== undefined && jwk.alg !== 'RS256')) continue;
      try {
        next.set(jwk.kid, createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e } as JsonWebKey, format: 'jwk' }));
      } catch {
        /* A malformed key is skipped, never trusted. */
      }
    }
    this.#keys = next;
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
    this.#keysUntil = this.#now() + Math.min(86_400, Math.max(60, maxAge)) * 1000;
  }

  async #key(kid: string): Promise<KeyObject | undefined> {
    if (this.#keysUntil <= this.#now()) await this.#loadKeys();
    let key = this.#keys.get(kid);
    if (!key && this.#now() - this.#lastForced >= REFETCH_COOLDOWN_MS) {
      // Rotation: an unseen kid forces one refetch, rate-limited so forged kids cannot hammer Google.
      this.#lastForced = this.#now();
      await this.#loadKeys();
      key = this.#keys.get(kid);
    }
    return key;
  }

  /** The whole check for one call: the header and the project number it must be meant for. */
  async check(authorization: string | undefined, projectNumber: string): Promise<GcVerdict> {
    const no = (why: string): GcVerdict => ({ ok: false, why });
    if (privateLocalOn()) return no('private local mode is on');
    if (!projectNumberOk(projectNumber)) return no('this hook has no project number yet');
    const m = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/.exec(String(authorization ?? '').trim());
    if (!m || m[1].length > 16_384) return no('no Authorization: Bearer token');
    const parts = m[1].split('.');
    let header: Record<string, unknown>;
    let claims: Record<string, unknown>;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      return no('not a token');
    }
    if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) return no('not a token');
    if (header.alg !== 'RS256') return no('the algorithm is not RS256');
    if (header.crit !== undefined || typeof header.kid !== 'string') return no('not a token');
    let key: KeyObject | undefined;
    try {
      key = await this.#key(header.kid);
    } catch {
      return no("couldn't fetch Google's keys");
    }
    if (!key) return no('an unknown key');
    if (!verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) return no('the signature does not match');
    if (claims.iss !== GC_ISSUER) return no('the issuer is not Google Chat');
    const aud = claims.aud;
    const want = projectNumber.trim();
    if (!(aud === want || (Array.isArray(aud) && aud.includes(want)))) return no('the audience is not this project');
    const now = this.#now() / 1000;
    if (typeof claims.exp !== 'number' || claims.exp + SKEW_S < now) return no('the token expired');
    if (claims.iat !== undefined && (typeof claims.iat !== 'number' || claims.iat - SKEW_S > now)) return no('the token is not valid yet');
    return { ok: true };
  }
}
