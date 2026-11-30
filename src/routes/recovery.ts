// T70 (ROADMAP_AFTER_3.42 F11): "Lost your token?" on the sign-in page (src/recovery.ts has the rules).
// Before sign-in (never on the demo; JSON from this site only; every try counted per address):
//   POST /api/recovery/start          → the ways this server offers ({ email: "f•••@e•••.com" | null, chat: ["telegram"] })
//   POST /api/recovery/code           {code}                → a new owner token (shown once) and this device signed in
//   POST /api/recovery/email/send     {}                    → a link to the confirmed recovery address (15 minutes, once)
//   POST /api/recovery/email/finish   {secret, totp?}       → as /code (the authenticator code too while two-step is on)
//   POST /api/recovery/chat/send      {}                    → a one-time code in the linked Telegram or Discord chat
//   POST /api/recovery/chat/finish    {code, totp?}         → as /email/finish
// Signed in (the web app only, not apps signed in with a device code):
//   GET    /api/recovery               → codes left, the address, the chat, a reset this device should hear about
//   POST   /api/recovery/codes         {proof} → ten new codes, shown once
//   POST   /api/recovery/codes/saved   → Setup and Today stop asking
//   PUT    /api/recovery/email         {address, proof} → a code is sent there; DELETE removes it
//   POST   /api/recovery/email/confirm {code}
//   POST   /api/recovery/not-me        → every other device signed out, a new token for this one
//   POST   /api/recovery/notice-ok     → "It was me"
// Email and chat are the owner's (a household member gets codes and passkeys, in their own space only).
import { serverBotsApp } from '../bridges/own-bots.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppContext } from '../chat.ts';
import { cookies, clientIp, HttpError, readJson, send } from '../http.ts';
import { LoginLimiter, SESSION_COOKIE, type OwnerAuth } from '../auth.ts';
import { en, trOwner } from '../i18n.ts';
import { identityOf } from '../persona.ts';
import { rawEmail } from '../google.ts';
import { telegramSettings } from '../bridges/telegram.ts';
import { discordSettings } from '../bridges/discord.ts';
import { MEMBER_TOKEN_PREFIX } from '../household.ts';
import { EMAIL_RE, LINK_MS, maskAddress, onChatNotMe, TokenRecovery, type RecoveryWay } from '../recovery.ts';
import type { DeviceGate } from '../device-gate.ts';
import type { ServerOptions } from '../server.ts';
import { originOf } from './share.ts';

export interface RecoveryDeps {
  app: AppContext;
  auth: OwnerAuth;
  opts: ServerOptions;
  spaceId: string;
  limiter: LoginLimiter;
  gate: DeviceGate;
  prunePush: () => void;
  confirmIdentity: (req: IncomingMessage, body: Record<string, unknown>, opt?: { passkey?: boolean }) => void;
}

type Mail = { to: string; subject: string; body: string };
/** A sign-in made this recently counts as proof it's the owner (the first codes right after Setup). */
const FRESH_MS = 15 * 60_000;

/** Sends through the owner's own mailbox (Gmail or the default other mailbox); never a paid service. */
async function ownMail(app: AppContext, m: Mail): Promise<void> {
  const accts = app.mailAccounts;
  const def = accts?.default();
  if (def && def.kind !== 'google') return void (await accts!.provider(def.id).send(m));
  const g = (def && accts?.googleOf(def.id)) || app.google;
  if (g?.status().gmail) return void (await g.api('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', body: { raw: rawEmail(m) } }));
  const other = accts?.list().find((x) => x.kind !== 'google' && !x.problem);
  if (!other) throw new Error('no mailbox');
  await accts!.provider(other.id).send(m);
}

const WAY_WORDS: Record<RecoveryWay, string> = { code: en('a recovery code'), email: en('a link sent by email'), chat: en('a code sent to the chat') };

export function createRecoveryRoutes(d: RecoveryDeps): {
  recovery: TokenRecovery;
  publicRoutes: (req: IncomingMessage, res: ServerResponse, method: string, parts: string[], cookie: (value: string, maxAge: number) => string) => Promise<boolean>;
  routes: (req: IncomingMessage, res: ServerResponse, method: string, parts: string[]) => Promise<boolean>;
} {
  const { app, auth, opts, limiter } = d;
  const member = Boolean(opts.member);
  // "A few tries per hour from one address": wrong codes and links, and every email or chat code sent.
  const hourly = new LoginLimiter(6, 60 * 60_000);
  const recovery = new TokenRecovery(auth, { now: () => app.now().getTime(), prefix: member ? `${MEMBER_TOKEN_PREFIX}${d.spaceId}.` : '' });
  const tr = (t: string, params?: Record<string, unknown>) => trOwner(t, app.settings.get(), params, identityOf(app.persona));
  const mail = opts.recoveryMail ?? ((m: Mail) => ownMail(app, m));
  const chats = (): ('telegram' | 'discord')[] => {
    if (member) return [];
    const out: ('telegram' | 'discord')[] = [];
    // T87: sign-in codes and security notices go through the main companion's own bots.
    const sb = serverBotsApp(app);
    if (sb.bridges?.telegram && telegramSettings(sb).ownerChatId) out.push('telegram');
    if (sb.bridges?.discord && discordSettings(sb).ownerUserId) out.push('discord');
    return out;
  };
  const when = (iso: string): string => {
    const tz = app.settings.get().timeZone;
    try {
      return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz || 'UTC', timeZoneName: 'short' });
    } catch {
      return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
    }
  };

  /** Every signed-in device (a notification and the open pages) and her chat, at once. */
  async function tellReset(at: string, ip: string, via: RecoveryWay): Promise<void> {
    const params = { time: when(at), ip, way: tr(WAY_WORDS[via]) };
    const line = tr('The owner token was reset from the sign-in page, at {time}, from {ip}, with {way}.', params);
    app.events?.publish({ type: 'token-recovered' } as never);
    await app.push?.notifyOwner(tr('Owner token reset'), `${line} ${tr('If this wasn’t you, open {brand} and press “This wasn’t me”: every device is signed out.')}`, '', 'token-recovered').catch(() => undefined);
    const chat = `${line} ${tr('If this wasn’t you, reply “not me” here: every device is signed out and that token stops working.')}`;
    await serverBotsApp(app).bridges?.telegram?.toOwner(chat).catch(() => false);
    await serverBotsApp(app).bridges?.discord?.toOwner(chat).catch(() => false);
  }

  /** The same steps for every way after the proof: this device signs in and gets the token once. */
  function signedBackIn(req: IncomingMessage, res: ServerResponse, cookie: (value: string, maxAge: number) => string, token: string, ip: string, via: RecoveryWay): void {
    limiter.reset(ip);
    auth.markSignedIn();
    console.log(`Sara: the owner token was reset from the sign-in page (${via}).`);
    const at = recovery.recent()?.at ?? app.now().toISOString();
    void tellReset(at, ip, via);
    d.gate.signIn(req, res, cookie, { body: { token }, signedIn: (id) => recovery.noteSession(id) });
  }

  // "not me" from the owner's private chat (the bridges call this only for the verified owner).
  if (!opts.demo && !member) {
    onChatNotMe(app, async () => {
      const r = recovery.notMe();
      if (!r) return undefined; // no reset lately: an ordinary message to her
      auth.signOut('others');
      d.prunePush();
      console.log('Sara: "This wasn\'t me" from the chat: every device was signed out.');
      return tr('Done: every device and app is signed out and the token made from the sign-in page no longer works. To get back in, use a passkey, another way under “Lost your token?”, or make a new token on the server.');
    });
  }

  const wrong = (ip: string, msg: string, extra?: Record<string, unknown>): never => {
    limiter.fail(ip);
    hourly.fail(ip, app.now().getTime());
    throw new HttpError(401, msg, extra);
  };

  async function publicRoutes(req: IncomingMessage, res: ServerResponse, method: string, parts: string[], cookie: (value: string, maxAge: number) => string): Promise<boolean> {
    const [a, b, c] = parts;
    if (a !== 'recovery' || method !== 'POST' || opts.demo) return false;
    const way = c ? `${b}/${c}` : b;
    if (!['start', 'code', 'email/send', 'email/finish', 'chat/send', 'chat/finish'].includes(way ?? '')) return false;
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Expected application/json');
    const o = req.headers.origin;
    if (o && (() => { try { return new URL(o).host !== req.headers.host; } catch { return true; } })()) throw new HttpError(403, 'Cross-origin request refused.');
    const ip = clientIp(req, opts.trustProxy);
    if (limiter.blocked(ip) || hourly.blocked(ip, app.now().getTime())) throw new HttpError(429, 'Too many attempts. Try again later.');
    const body = await readJson(req);

    if (way === 'start') {
      limiter.fail(ip, Date.now(), 0.2);
      const e = member ? undefined : recovery.emailTarget();
      return void send(res, 200, { email: e ? maskAddress(e.address) : null, chat: chats() }), true;
    }
    if (way === 'code') {
      if (!recovery.useCode(body.code)) wrong(ip, en('That recovery code is wrong or was already used.'));
      return void signedBackIn(req, res, cookie, recovery.reset('code', ip), ip, 'code'), true;
    }
    if (member && (b === 'email' || b === 'chat')) throw new HttpError(404, 'Not found');
    if (way === 'email/send' || way === 'chat/send') {
      // Each send counts like a wrong try (a few per hour from one address), and at most a few go out per hour in all.
      hourly.fail(ip, app.now().getTime());
      const target = b === 'email' ? recovery.emailTarget() : undefined;
      if (b === 'email' && !target) throw new HttpError(404, 'No recovery address is confirmed on this server.');
      if (b === 'chat' && !chats().length) throw new HttpError(404, 'Her chat is not linked on this server.');
      if (!recovery.maySend(b as 'email' | 'chat')) throw new HttpError(429, 'Enough were sent this hour. Use the last one, or try again later.');
      const minutes = LINK_MS / 60_000;
      if (target) {
        const secret = recovery.issue('email');
        // The secret goes after # (never sent to a server, so never in a log); the address is the one the owner set it up from.
        const link = `${target.origin}/#recover=${secret}`;
        try {
          await mail({ to: target.address, subject: tr('Get back in to {brand}'), body: `${tr('Someone (we hope you) asked to get back in to {brand} from the sign-in page, from {ip}.', { ip })}\n\n${tr('Open this link within {n} minutes to make a new owner token. It works once:', { n: minutes })}\n${link}\n\n${tr('Not you? Ignore this email: nothing changes without the link.')}` });
        } catch {
          throw new HttpError(502, 'The email could not be sent from your mailbox. Try another way.');
        }
        return void send(res, 200, { sent: true, minutes }), true;
      }
      const code = recovery.issue('chat');
      const text = tr('Your code to get back in to {brand}: {code}. It works once, for {n} minutes. Not you? Ignore this: nobody gets in without it.', { code, n: minutes });
      let ok = false;
      for (const ch of chats()) ok = (await serverBotsApp(app).bridges?.[ch]?.toOwner(text).catch(() => false)) === true || ok;
      if (!ok) throw new HttpError(502, 'The chat could not be reached. Try another way.');
      return void send(res, 200, { sent: true, minutes }), true;
    }
    // email/finish, chat/finish
    const r = recovery.finish(b as 'email' | 'chat', b === 'email' ? body.secret : body.code, body.totp, { ip });
    if (!r.ok) {
      if (r.reason === 'two-step') throw new HttpError(401, 'Enter the 6-digit code from your authenticator app.', { twoStep: true });
      if (r.reason === 'two-step-wrong') wrong(ip, en('That code is wrong or was already used. Wait for the next one.'), { twoStep: true });
      wrong(ip, b === 'email' ? en('This link is wrong, was already used, or is older than 15 minutes. Send a new one.') : en('That code is wrong, was already used, or is older than 15 minutes. Send a new one.'));
    }
    if (r.ok) signedBackIn(req, res, cookie, r.token, ip, b as RecoveryWay);
    return true;
  }

  const sessionOf = (req: IncomingMessage): string | undefined => (req.headers.authorization ? undefined : auth.sessionId(cookies(req)[SESSION_COOKIE]));
  /** Proof for making codes or setting the address: a sign-in from the last 15 minutes, else the token, the two-step code or a passkey. */
  const proveIt = (req: IncomingMessage, body: Record<string, unknown>) => {
    const made = auth.sessionCreatedAt(sessionOf(req));
    const fresh = made !== undefined && app.now().getTime() - Date.parse(made) < FRESH_MS;
    if (!fresh || body.token || body.code || body.passkey) d.confirmIdentity(req, body, { passkey: true });
  };
  const view = (req: IncomingMessage) => {
    const id = sessionOf(req);
    const notice = recovery.noticeFor(id, auth.sessionCreatedAt(id));
    return { ...recovery.status(), chat: chats(), member, ...(notice ? { notice: { ...notice, time: when(notice.at) } } : {}) };
  };

  async function routes(req: IncomingMessage, res: ServerResponse, method: string, parts: string[]): Promise<boolean> {
    const [a, b, c] = parts;
    if (a !== 'recovery') return false;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (!b && method === 'GET') return void send(res, 200, view(req)), true;
    if (b === 'codes' && !c && method === 'POST') {
      const body = await readJson(req);
      d.gate.askFirst(req, 'password');
      proveIt(req, body);
      return void send(res, 200, { codes: recovery.makeCodes(), ...view(req) }), true;
    }
    if (b === 'codes' && c === 'saved' && method === 'POST') {
      recovery.markSaved();
      return void send(res, 200, view(req)), true;
    }
    if (b === 'notice-ok' && !c && method === 'POST') {
      const id = sessionOf(req);
      if (id) recovery.seen(id);
      return void send(res, 200, view(req)), true;
    }
    if (b === 'not-me' && !c && method === 'POST') {
      const id = sessionOf(req);
      const r = recovery.recent();
      const made = auth.sessionCreatedAt(id);
      // Only a device that was signed in before the reset (not the one that got back in).
      if (!id || !r || !made || Date.parse(made) >= Date.parse(r.at)) throw new HttpError(409, 'There is no recent reset this device can undo.');
      const out = recovery.notMe()!;
      auth.signOut('others', id);
      d.prunePush();
      console.log('Sara: "This wasn\'t me": every other device was signed out.');
      void serverBotsApp(app).bridges?.telegram?.toOwner(tr('You pressed “This wasn’t me”: every other device is signed out and there is a new owner token.')).catch(() => false);
      void serverBotsApp(app).bridges?.discord?.toOwner(tr('You pressed “This wasn’t me”: every other device is signed out and there is a new owner token.')).catch(() => false);
      return void send(res, 200, { token: out.token, ...view(req) }), true;
    }
    if (b === 'email' && member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    if (b === 'email' && !c && method === 'PUT') {
      const body = await readJson(req);
      d.gate.askFirst(req, 'password');
      proveIt(req, body);
      if (!EMAIL_RE.test(String(body.address ?? '').trim())) throw new HttpError(400, 'That does not look like an email address.');
      if (!recovery.maySend('confirm')) throw new HttpError(429, 'Enough were sent this hour. Use the last one, or try again later.');
      const code = recovery.setEmail(String(body.address), originOf(req, opts.trustProxy));
      try {
        await mail({ to: String(body.address).trim(), subject: tr('Confirm your recovery address for {brand}'), body: `${tr('Your code: {code}', { code })}\n\n${tr('Type it in Settings → Devices and sign-in within {n} minutes. Then, if you ever lose your owner token, the sign-in page can send a link here.', { n: LINK_MS / 60_000 })}` });
      } catch {
        recovery.removeEmail();
        throw new HttpError(502, 'The email could not be sent from your mailbox. Check Settings → Email and calendar.');
      }
      return void send(res, 200, view(req)), true;
    }
    if (b === 'email' && c === 'confirm' && method === 'POST') {
      const body = await readJson(req);
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      if (!recovery.confirmEmail(body.code)) {
        limiter.fail(ip);
        throw new HttpError(400, 'That code is wrong or older than 15 minutes. Send a new one.');
      }
      return void send(res, 200, view(req)), true;
    }
    if (b === 'email' && !c && method === 'DELETE') {
      recovery.removeEmail();
      return void send(res, 200, view(req)), true;
    }
    throw new HttpError(404, 'Not found');
  }

  return { recovery, publicRoutes, routes };
}
