// Phase 87 (computer use CU1, docs/design/COMPUTER_USE.md §3, §3.5, §9): the hands channel and its
// routes. The WebSocket /api/hands takes only a `hands` token in an Authorization header: cookies
// (and any Origin header, which a web page always sends) are refused, so no page, preview or site
// can open it. Making the token (POST /api/hands/pair, a fresh confirmation) lives in src/server.ts
// next to the other sign-in routes that confirm it's you.
//
//   GET    /api/hands                       the computers (connected or not), the member switch, the app link
//   DELETE /api/hands/<id>                  sign that computer out (its connection closes now)
//   POST   /api/hands/<id>/op               the owner tries one op on it (Settings → Try it, the conformance script)
//   POST   /api/hands/<id>/stop             stop everything running on it (and its dev tunnels)
//   GET    /api/hands/<id>/tunnels          Phase 89: the dev tunnels open to it
//   POST   /api/hands/<id>/tunnel-test      Phase 89: "Try the dev tunnel" (a built-in test page, 5 minutes)
//   DELETE /api/hands/<id>/tunnels/<tid>    Phase 89: close one dev tunnel
//   GET    /api/hands/<id>/logins           Phase 90: the logins saved on that computer (names and sites, asked of it now)
//   DELETE /api/hands/<id>/logins/<name>    Phase 90: remove one there (the computer removes it and says so)
//   DELETE /api/hands/<id>/logins           Phase 90: remove all of this Sara's logins there
//   POST   /api/hands/<id>/relock           Phase 91: lock that computer's password managers again now
//   GET    /api/computer                    the server-wide choices; PUT changes them (owner only)
//   GET    /api/computer/frame/<id>?after=n the live view: the newest frame after n (long-poll, memory only)
//   GET    /api/computer/thumb/<sha>        a step thumbnail from the run record
import { HANDS_FREE_FOR, handsFreeFor } from '../handsfree.ts';
import { ALWAYS_FOR, AlwaysAllowError, alwaysAllowView, mayAlwaysAllow, setAlwaysAllow } from '../always-allow.ts';
import { policy } from '../policy-profile.ts';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { APPS_PAGE } from '../cards.ts';
import { ACT_LEVELS, actLevel, type ActLevel } from '../computer-policy.ts';
import { HandsError, loginViews, SERVER_ONLY_OPS } from '../hands.ts';
import { TunnelError } from '../tunnel.ts';
import { HttpError, readJson, SECURITY_HEADERS, send } from '../http.ts';
import { acceptWebSocket, refuseUpgrade } from '../ws.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';
import { en, trOwner } from '../i18n.ts';

const OWNER_ONLY = { ownerOnly: true };
/** Phase 90: a computer's answer about its logins, cut to names, sites and dates. */
function loginList(raw: unknown): { name: string; sites: string[]; created?: string; lastUsed?: string }[] {
  const views = loginViews(raw);
  const dated = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  return views.map((v) => {
    const x = dated.find((r) => r && typeof r === 'object' && String(r.name ?? '').trim() === v.name) ?? {};
    const iso = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s) ? s : undefined);
    const created = iso(x.created);
    const lastUsed = iso(x.lastUsed);
    return { ...v, ...(created ? { created } : {}), ...(lastUsed ? { lastUsed } : {}) };
  });
}

/** The upgrade to /api/hands (true when this handled it). */
export function createHandsUpgrade(ctx: RouteCtx): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  const { app, auth, opts } = ctx;
  return (req, socket, head) => {
    const hub = app.hands;
    if (opts.demo || !hub) return refuseUpgrade(socket, 404, 'Not Found');
    // §3.3: never a browser: cookies and Origin headers are refused, the token is required.
    if (req.headers.cookie || req.headers.origin) return refuseUpgrade(socket, 403, 'Forbidden');
    const h = String(req.headers.authorization ?? '');
    const id = h.startsWith('Bearer ') ? auth.handsTokenId(h.slice(7).trim()) : undefined;
    if (!id) return refuseUpgrade(socket, 401, 'Unauthorized');
    if (!hub.allowed()) return refuseUpgrade(socket, 403, 'Forbidden');
    if (opts.member && opts.member.record()?.status !== 'active') return refuseUpgrade(socket, 403, 'Forbidden');
    const ws = acceptWebSocket(req, socket, head);
    if (!ws) return;
    // Phase 88: the app renews its token over this connection (it holds a valid one right now).
    hub.attach(id, auth.deviceLabelOf(id) ?? "Sara's hands", ws, { renew: () => auth.renewHandsId(id) });
  };
}

export function createHandsRoutes(ctx: RouteCtx): RouteHandler {
  const { app, auth, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (a !== 'hands' && a !== 'computer') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    // W0.7 (src/always-allow.ts): this person's Always allow everything switch (no computer needed:
    // it covers commands and every tool's card too). On = the password/code/passkey again + the warning.
    if (a === 'computer' && b === 'always' && !c) {
      if (method === 'GET') return send(res, 200, alwaysAllowView(app as never));
      if (method === 'DELETE') return send(res, 200, setAlwaysAllow(app as never, { on: false }));
      if (method === 'PUT') {
        const body = await readJson(req);
        if (body.for !== undefined && !(ALWAYS_FOR as readonly string[]).includes(body.for as string)) throw new HttpError(400, en('for: 1h, 1d or off.'));
        if (body.on !== true) return send(res, 200, setAlwaysAllow(app as never, { on: false }));
        if (!mayAlwaysAllow(app as never).ok) throw new HttpError(403, mayAlwaysAllow(app as never).why ?? en('Not available here.'));
        if (body.warned !== true) throw new HttpError(400, en('Always allow everything needs the warning first.'));
        // C15: from a remote device the owner approves it first; then it's really them (step-up).
        ctx.askFirst(req, 'allow-all');
        ctx.confirmIdentity(req, body, { passkey: true });
        try {
          return send(res, 200, setAlwaysAllow(app as never, { on: true, for: body.for, warned: true }));
        } catch (err) {
          if (err instanceof AlwaysAllowError) throw new HttpError(err.status, err.message);
          throw err;
        }
      }
    }
    const hub = app.hands;
    if (!hub) throw new HttpError(404, 'Computer use is not available here.');
    // Members: only with the owner's switch on, and the server-wide choices stay the owner's.
    if (opts.member && (!hub.allowed() || (a === 'computer' && !b && method !== 'GET'))) throw new HttpError(403, 'Only the owner of this server can use this.', OWNER_ONLY);
    const settingsView = () => {
      const cu = app.settings.get().computerUse ?? {};
      return { members: cu.members === true, level: actLevel(cu.level), approvals: cu.approvals === 'step' || cu.approvals === 'never' ? cu.approvals : 'task', handsFreeFor: handsFreeFor(cu.handsFreeFor), always: (cu.always ?? []).map((x) => ({ site: x.site, kind: x.kind, at: x.at })), alwaysWarned: cu.alwaysWarned === true, checkupExtensions: cu.checkupExtensions !== false };
    };

    if (a === 'computer') {
      if (!b && method === 'GET') return send(res, 200, { ...settingsView(), allowed: hub.allowed(), role: opts.member ? 'member' : 'owner' });
      if (!b && method === 'PUT') {
        const body = await readJson(req);
        if (body.members !== undefined && typeof body.members !== 'boolean') throw new HttpError(400, 'members must be true or false.');
        if (body.level !== undefined && !ACT_LEVELS.includes(body.level as never)) throw new HttpError(400, 'level: ask, task or always.');
        if (body.checkupExtensions !== undefined && typeof body.checkupExtensions !== 'boolean') throw new HttpError(400, 'checkupExtensions must be true or false.');
        if (body.approvals !== undefined && !['step', 'task', 'never'].includes(body.approvals as string)) throw new HttpError(400, 'approvals: step, task or never.');
        if (body.handsFreeFor !== undefined && !(HANDS_FREE_FOR as readonly string[]).includes(body.handsFreeFor as string)) throw new HttpError(400, 'handsFreeFor: 15m, 1h or stop.');
        const cu = { ...(app.settings.get().computerUse ?? {}) };
        if (typeof body.members === 'boolean') cu.members = body.members;
        // Phase 94: browser extensions in check-ups (shown only, never changed).
        if (typeof body.checkupExtensions === 'boolean') cu.checkupExtensions = body.checkupExtensions;
        // HANDSFREE: "Never ask except the hard limits", from a remote device, asks the owner first (like Always allowed).
        if (body.approvals !== undefined) {
          // An organization policy that forbids "Always allowed" forbids this too.
          if (body.approvals === 'never') policy().guard('alwaysAllow', true);
          if (body.approvals === 'never' && cu.approvals !== 'never') ctx.askFirst(req, 'allow-all');
          cu.approvals = body.approvals as 'step' | 'task' | 'never';
        }
        if (body.handsFreeFor !== undefined) cu.handsFreeFor = body.handsFreeFor as '15m' | '1h' | 'stop';
        // Phase 88: "Always allowed" shows its warning once (the page asks before sending this).
        if (body.level !== undefined) {
          policy().guard('alwaysAllow', body.level === 'always');
          // C15: Always allowed, from a remote device, asks the owner first.
          if (body.level === 'always' && cu.level !== 'always') ctx.askFirst(req, 'allow-all');
          if (body.level === 'always' && body.warned !== true && cu.alwaysWarned !== true) throw new HttpError(400, 'Always allowed needs the warning first.');
          cu.level = body.level as ActLevel;
          if (body.level === 'always') cu.alwaysWarned = true;
        }
        if (body.alwaysWarned === true) cu.alwaysWarned = true;
        // Remove one "always allowed" site + kind (or all of them).
        if (body.removeAlways !== undefined) {
          const rm = body.removeAlways as { site?: unknown; kind?: unknown } | 'all';
          cu.always = rm === 'all' ? [] : (cu.always ?? []).filter((x) => !(typeof rm === 'object' && rm && x.site === rm.site && x.kind === rm.kind));
        }
        app.settings.update({ computerUse: cu });
        return send(res, 200, settingsView());
      }
      // HANDSFREE: the stretch of one conversation (the chat's banner and the step log), and Stop.
      if (b === 'handsfree' && c && !d) {
        if (!app.store.getConversation(c)) throw new HttpError(404, 'Not found');
        if (method === 'GET') return send(res, 200, hub.handsFree.view(c));
        if (method === 'DELETE') {
          hub.handsFree.stop(c, 'you');
          return send(res, 200, hub.handsFree.view(c));
        }
      }
      if (b === 'frame' && c && !d && method === 'GET') {
        const url = new URL(req.url ?? '/', 'http://x');
        const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
        const wait = url.searchParams.get('wait') === '1';
        const ac = new AbortController();
        req.on('close', () => ac.abort());
        const f = wait ? await hub.waitFrame(c, after, 25_000, ac.signal) : hub.frame(c, after);
        if (!f) return send(res, 200, { n: after, image: null, usedBy: hub.usedBy(c) ?? null });
        return send(res, 200, { n: f.n, at: f.at, w: f.w ?? null, h: f.h ?? null, image: `data:${f.mime};base64,${f.data.toString('base64')}`, usedBy: hub.usedBy(c) ?? null });
      }
      if (b === 'thumb' && c && !d && method === 'GET') {
        const t = app.runs?.thumb(c);
        if (!t) throw new HttpError(404, 'Not found');
        res.writeHead(200, { 'content-type': t.mime, 'cache-control': 'private, max-age=86400, immutable', ...SECURITY_HEADERS });
        return void res.end(t.data);
      }
      throw new HttpError(404, 'Not found');
    }

    // ---- /api/hands ----
    if (!b && method === 'GET') return send(res, 200, { devices: hub.devices(), tunnels: hub.tunnels.list(), ...settingsView(), allowed: hub.allowed(), role: opts.member ? 'member' : 'owner', downloadUrl: APPS_PAGE });
    if (b === 'pair' || b === 'renew') return NEXT; // src/server.ts (needs the confirmation helpers)
    if (!b) throw new HttpError(404, 'Not found');
    const known = hub.devices().find((x) => x.id === b);
    if (!known) throw new HttpError(404, 'No such computer.');
    if (!c && method === 'DELETE') {
      auth.signOut(b);
      hub.disconnect(b);
      return send(res, 200, { ok: true, devices: hub.devices() });
    }
    if (c === 'stop' && !d && method === 'POST') {
      await readJson(req).catch(() => ({}));
      return send(res, 200, { ok: true, cancelled: hub.cancelAll(b) });
    }
    // Phase 89: the dev tunnels to this computer.
    if (c === 'tunnels' && !d && method === 'GET') return send(res, 200, { tunnels: hub.tunnels.list({ deviceId: b }) });
    if (c === 'tunnels' && d && parts.length === 4 && method === 'DELETE') {
      const t = hub.tunnels.get(d);
      if (!t || t.deviceId !== b) throw new HttpError(404, 'No such tunnel.');
      hub.tunnels.close(d, 'closed by the owner');
      return send(res, 200, { ok: true, tunnels: hub.tunnels.list({ deviceId: b }) });
    }
    // Phase 90: the logins saved on that computer. They live only there: the computer lists and
    // removes them itself and answers with names and sites (never a username or password).
    if (c === 'logins' && parts.length <= 4 && (method === 'GET' || method === 'DELETE')) {
      if (method === 'DELETE') await readJson(req).catch(() => ({}));
      const h = hub.hello(b);
      if (!hub.connected(b) || !h) return send(res, 200, { connected: false, supported: false, logins: [] });
      if (!(h.ops ?? []).includes('b.logins')) return send(res, 200, { connected: true, supported: false, logins: [] });
      const ac = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });
      try {
        if (method === 'GET') {
          const r = await hub.request(b, 'b.logins', {}, { signal: ac.signal, deadlineMs: 15_000 });
          return send(res, 200, { connected: true, supported: true, logins: loginList(r.result.logins), verify: r.result.verify === true, vault: h.vault?.kind ?? '' });
        }
        let name = '';
        try {
          name = d ? decodeURIComponent(d) : '';
        } catch {
          throw new HttpError(400, 'Not a login name.');
        }
        const r = await hub.request(b, 'b.forgetLogin', d ? { name } : { all: true }, { signal: ac.signal, deadlineMs: 15_000 });
        return send(res, 200, { ok: true, connected: true, supported: true, removed: Number(r.result.removed) || 0, logins: loginList(r.result.logins) });
      } catch (err) {
        if (err instanceof HandsError) return send(res, 200, { ok: false, connected: hub.connected(b), supported: true, logins: [], error: { code: err.code, message: err.message } });
        throw err;
      }
    }
    // Phase 91: "Lock now": the computer locks every password manager it unlocked for Sara (it answers
    // which, by id; it can't be asked to unlock one: only the person there does that, in its own window).
    if (c === 'relock' && !d && method === 'POST') {
      await readJson(req).catch(() => ({}));
      const h = hub.hello(b);
      if (!hub.connected(b) || !h) return send(res, 200, { ok: false, connected: false, error: { code: 'offline', message: trOwner(en('That computer is not connected right now.'), app.settings.get()) } });
      if (!(h.ops ?? []).includes('b.relock')) return send(res, 200, { ok: false, connected: true, error: { code: 'unsupported', message: trOwner(en('The {brand} app there has no password managers yet: update it.'), app.settings.get()) } });
      try {
        const r = await hub.request(b, 'b.relock', {}, { deadlineMs: 30_000 });
        const locked = Array.isArray(r.result.locked) ? (r.result.locked as unknown[]).map(String).filter((x) => /^[a-z0-9]{1,20}$/.test(x)) : [];
        return send(res, 200, { ok: true, connected: true, locked, managers: hub.hello(b)?.managers ?? [] });
      } catch (err) {
        if (err instanceof HandsError) return send(res, 200, { ok: false, connected: hub.connected(b), error: { code: err.code, message: err.message } });
        throw err;
      }
    }
    if (c === 'tunnel-test' && !d && method === 'POST') {
      await readJson(req).catch(() => ({}));
      try {
        const t = await hub.tunnels.openTest(b);
        return send(res, 200, { ok: true, tunnel: t });
      } catch (err) {
        if (err instanceof TunnelError || err instanceof HandsError) return send(res, 200, { ok: false, error: { code: err.code, message: err.message } });
        throw err;
      }
    }
    if (c === 'op' && !d && method === 'POST') {
      // The owner's own test of a computer ("Try it" in Settings, scripts/hands-conformance.ts). The
      // device still runs only its own command set; anything else comes back refused.
      const body = await readJson(req, 32 * 1024);
      const op = String(body.op ?? '');
      if (!/^[a-z]\.[A-Za-z]{1,30}$/.test(op)) throw new HttpError(400, 'op: like "b.open".');
      // Phase 89: a tunnel is only ever opened by the server, after its own port-ownership check.
      if (SERVER_ONLY_OPS.has(op)) return send(res, 200, { ok: false, error: { code: 'server_only', message: trOwner(en('{op} is sent only by the server itself (the dev tunnel checks the port first): use "Try the dev tunnel".'), app.settings.get(), { op }) } });
      const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
      const ac = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });
      try {
        const r = await hub.request(b, op, args, { signal: ac.signal, ...(typeof body.id === 'string' && /^[\w-]{4,64}$/.test(body.id) ? { id: body.id } : {}), ...(Number(body.deadlineMs) > 0 ? { deadlineMs: Number(body.deadlineMs) } : {}) });
        return send(res, 200, { ok: true, result: r.result, images: r.images.map((i) => ({ kind: i.kind, mime: i.mime, w: i.w ?? null, h: i.h ?? null, bytes: i.data.length, data: `data:${i.mime};base64,${i.data.toString('base64')}` })) });
      } catch (err) {
        if (err instanceof HandsError) return send(res, 200, { ok: false, error: { code: err.code, message: err.message } });
        throw err;
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
