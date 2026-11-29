// T62: what another companion may use of the person's mailboxes, Google and Spotify (her share list,
// src/companion-access.ts). Owner only, never the demo or a household member's guest. The request
// goes to the companion that is open (src/server.ts pickCompanion), so `app` is hers.
// T88: every companion has her own accounts now (src/companion-accounts.ts); this list is only about
// the main companion's (the person's) accounts he chooses to share, per account, default not shared.
//   GET /api/companion-access  → { main, name, mainName, access, all, mail: [{id, address, kind}], google, spotify,
//                                  own (hers: counts), companions (main only: [{id, name}]), shares (main only) }
//   PUT /api/companion-access  { mail?: string[], google?: boolean, spotify?: boolean }        (her page)
//   PUT /api/companion-access  { share: { kind: 'mail'|'google'|'spotify', id?, with: string[], all: boolean } }  (the main page)
import { accessFor, mergeAccess, realOf, sharedWithAll, type CompanionAccess } from '../companion-access.ts';
import { HttpError, readJson, send } from '../http.ts';
import { clearTodayCache } from '../today.ts';
import { MAIN_ID } from '../companions.ts';
import { phoneCallSettings, PHONE_VAULT } from '../phone-calls.ts';
import { GITHUB_VAULT } from '../tools/coding.ts';
import { HOME_VAULT } from '../tools/home.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

type Kind = 'mail' | 'google' | 'spotify' | 'home';
const has = (a: CompanionAccess, kind: Kind, id?: string) => (kind === 'mail' ? Boolean(id) && a.mail.includes(id!) : a[kind] === true);
const withShare = (a: CompanionAccess, kind: Kind, on: boolean, id?: string): Partial<CompanionAccess> =>
  kind === 'mail' ? { mail: on ? [...new Set([...a.mail, id!])] : a.mail.filter((x) => x !== id) } : { [kind]: on };

export function createCompanionAccessRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const main = !app.companionId || app.companionId === MAIN_ID;
  // The person's accounts are the main companion's (the server's own, not anyone's view of them).
  const person = () => opts.companions?.main.app ?? app;
  const spaceDir = () => person().dataDir;
  /** Her own value for one of the keys she acts with (her vault in front of the server's: same value = the shared one). */
  const ownSecret = (key: string) => {
    const mine = app.vault.get(key);
    if (!mine) return false;
    const sharedHome = mergeAccess(accessFor(app.dataDir).get(), sharedWithAll(spaceDir()).get()).home === true;
    return !(key === HOME_VAULT && sharedHome && mine === person().vault.get(key));
  };
  const others = () => (opts.companions?.all() ?? []).filter((c) => c.id !== MAIN_ID);
  const view = () => {
    const p = person();
    const mail = realOf(p.mailAccounts);
    const google = realOf(p.google)?.status();
    const spotify = realOf(p.spotify)?.status();
    const all = sharedWithAll(spaceDir()).get();
    const mailList = (mail?.list() ?? []).map((x) => ({ id: x.id, address: x.address, kind: x.kind }));
    const out: Record<string, unknown> = {
      main,
      name: app.persona.name,
      mainName: p.persona.name,
      // The first companion's accounts are hers (null: no share list of her own).
      access: main ? null : accessFor(app.dataDir).get(),
      all,
      mail: mailList,
      google: { connected: Boolean(google?.connected) || (realOf(p.googleAccounts)?.all().length ?? 0) > 0 },
      spotify: { connected: Boolean(spotify?.connected) },
      // T88: the household's Home Assistant (the person's, shareable like an account).
      home: { connected: Boolean(p.settings.get().home?.url && realOf(p.vault).get(HOME_VAULT)) },
    };
    if (!main) {
      // T88: her own accounts (what the Settings pages connect while she is open).
      const ownMail = realOf(app.mailAccounts);
      out.own = {
        mail: ownMail && ownMail !== mail ? ownMail.list().length : 0,
        google: realOf(app.google) !== realOf(p.google) && Boolean(realOf(app.google)?.status().connected),
        spotify: realOf(app.spotify) !== realOf(p.spotify) && Boolean(realOf(app.spotify)?.status().connected),
        // T88: her own keys (src/companion-accounts.ts OWN_SECRET_KEYS), not the shared ones.
        github: ownSecret(GITHUB_VAULT),
        home: ownSecret(HOME_VAULT),
        phone: Boolean(phoneCallSettings(app).number) || ownSecret(PHONE_VAULT),
      };
    } else {
      const cs = others();
      out.companions = cs.map((c) => ({ id: c.id, name: c.app.persona.name }));
      const shares = (kind: Kind, id?: string) => ({ with: cs.filter((c) => has(accessFor(c.app.dataDir).get(), kind, id)).map((c) => c.id), all: has(all, kind, id) });
      out.shares = { mail: Object.fromEntries(mailList.map((m) => [m.id, shares('mail', m.id)])), google: shares('google'), spotify: shares('spotify'), home: shares('home') };
    }
    return out;
  };
  return async (req, res, method, parts) => {
    const [a, b] = parts;
    if (a !== 'companion-access' || b) return NEXT;
    if (opts.demo || app.demo || opts.member || app.member) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    if (method === 'GET') return send(res, 200, view());
    if (method !== 'PUT') throw new HttpError(405, 'Method not allowed');
    const body = await readJson(req);
    if (main) {
      // T88: "Share with" on the person's own account (each companion, or all of them, now and later).
      const sh = body.share as { kind?: unknown; id?: unknown; with?: unknown; all?: unknown } | undefined;
      if (!sh || typeof sh !== 'object') throw new HttpError(400, 'The first companion’s accounts are her own. Say which account to share, and with whom.');
      const kind = sh.kind === 'mail' || sh.kind === 'google' || sh.kind === 'spotify' || sh.kind === 'home' ? sh.kind : undefined;
      if (!kind) throw new HttpError(400, 'Say which account to share.');
      const id = kind === 'mail' ? String(sh.id ?? '') : undefined;
      if (kind === 'mail' && !(realOf(person().mailAccounts)?.list() ?? []).some((m) => m.id === id)) throw new HttpError(400, 'There is no such account.');
      if (sh.with !== undefined && !Array.isArray(sh.with)) throw new HttpError(400, 'Say which companions.');
      const want = new Set((Array.isArray(sh.with) ? sh.with : []).map(String));
      for (const c of others()) {
        const f = accessFor(c.app.dataDir);
        if (sh.with !== undefined) f.set(withShare(f.get(), kind, want.has(c.id), id));
        clearTodayCache(c.app);
      }
      if (sh.all !== undefined) {
        const f = sharedWithAll(spaceDir());
        f.set(withShare(f.get(), kind, sh.all === true, id));
      }
      return send(res, 200, view());
    }
    const patch: Partial<CompanionAccess> = {};
    if (body.mail !== undefined) {
      if (!Array.isArray(body.mail)) throw new HttpError(400, 'Say which mailboxes.');
      patch.mail = body.mail.map(String);
    }
    if (body.google !== undefined) patch.google = body.google === true;
    if (body.spotify !== undefined) patch.spotify = body.spotify === true;
    if (body.home !== undefined) patch.home = body.home === true;
    accessFor(app.dataDir).set(patch);
    // Her Today and briefing read her mail and calendars again.
    clearTodayCache(app);
    return send(res, 200, view());
  };
}
