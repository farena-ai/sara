// T119 (G14): ntfy, a push-only channel for her notifications. Each companion has her own (her own
// topic on her own server, her own optional access token: the owner rule that every companion owns
// her connections). Off until he turns it on; then her own messages (reminders, things she starts)
// and her notes for him (a goal finished, a watch fired) go to that topic as ntfy JSON messages.
// Nothing comes back: a phone with the ntfy app subscribed to the topic shows them.
// Private by default: a new topic is a long random name (on ntfy.sh the topic name is the only lock),
// and the text of her messages is left out unless he turns "Show the message text" on. Paused in
// private local mode, except a server at home (a LAN or tailnet address). Her replies in a chat he is
// in are never sent (he is already reading them).
import { randomBytes } from 'node:crypto';
import type { AppContext } from './chat.ts';
import type { HubEvent } from './events.ts';
import { HttpError } from './http.ts';
import { trOwner } from './i18n.ts';
import { isLanHost, isLoopbackHost, isPrivateAddress, isPrivateLocalError, netFetchPeer, privateLocalOn } from './net-guard.ts';

import type { NtfySettings } from './features/ntfy.ts';

export type { NtfySettings };

export const NTFY_SERVER = 'https://ntfy.sh';
const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;
const HOME_NAME = /\.(local|lan|home\.arpa|internal|ts\.net)$/i;
const TIMEOUT_MS = 10_000;

/** Her token's vault name (the main companion keeps the plain name, the T87 rule). */
export const ntfyVaultKey = (companionId?: string): string => (!companionId || companionId === 'main' ? 'ntfy:token' : `companion:${companionId}:ntfy:token`);

/** A fresh private topic: 20 random letters and digits after "sara-" (about 100 bits). */
export function newTopic(): string {
  const abc = 'abcdefghijkmnopqrstuvwxyz23456789';
  return `sara-${[...randomBytes(20)].map((b) => abc[b % abc.length]).join('')}`;
}

/** `https://ntfy.sh`, `ntfy.example.com`, `http://192.168.1.5:8080/` → the base URL; '' when not allowed. */
export function serverUrl(raw: unknown): string {
  let s = String(raw ?? '').trim();
  if (!s) return NTFY_SERVER;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return '';
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return '';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const home = isLoopbackHost(host) || isLanHost(host) || HOME_NAME.test(host);
  // Plain http only to a server at home; never a link-local or metadata address.
  if (u.protocol === 'http:' && !home) return '';
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  if (isPrivateAddress(host) && !isLoopbackHost(host) && !isLanHost(host)) return '';
  return `${u.protocol}//${u.host}`;
}

const atHome = (base: string): boolean => {
  try {
    const h = new URL(base).hostname.replace(/^\[|\]$/g, '');
    return isLoopbackHost(h) || isLanHost(h) || HOME_NAME.test(h);
  } catch {
    return false;
  }
};

export interface NtfyView {
  on: boolean;
  server: string;
  topic: string;
  preview: boolean;
  tokenSet: boolean;
  /** The topic's address to subscribe to in the ntfy app. */
  subscribe: string;
  paused: boolean;
}

/** What Settings shows. A companion with no topic yet is offered a fresh private one (not saved until she is). */
export function ntfyView(app: AppContext): NtfyView {
  const s = app.settings.get().ntfy ?? {};
  const server = serverUrl(s.server) || NTFY_SERVER;
  const topic = s.topic && TOPIC.test(s.topic) ? s.topic : newTopic();
  return { on: s.on === true && Boolean(s.topic), server, topic, preview: s.preview === true, tokenSet: Boolean(app.vault.get(ntfyVaultKey(app.companionId))), subscribe: `${server}/${topic}`, paused: privateLocalOn() && !atHome(server) };
}

/** PUT /api/ntfy: the checked settings (and the token: a value sets it, '' removes it). */
export function ntfyPut(app: AppContext, body: Record<string, unknown>): NtfyView {
  const cur = app.settings.get().ntfy ?? {};
  const next: NtfySettings = { ...cur };
  if (body.server !== undefined) {
    const u = serverUrl(body.server);
    if (!u) throw new HttpError(400, 'Use an https address for the ntfy server (plain http only for a server at home).');
    next.server = u === NTFY_SERVER ? undefined : u;
  }
  if (body.topic !== undefined) {
    const t = String(body.topic ?? '').trim();
    if (!TOPIC.test(t)) throw new HttpError(400, 'A topic is 1 to 64 letters, digits, - or _.');
    next.topic = t;
  }
  if (body.preview !== undefined) next.preview = body.preview === true;
  if (body.on !== undefined) next.on = body.on === true;
  if (next.on && !next.topic) throw new HttpError(400, 'Pick a topic first.');
  if (body.token !== undefined) {
    const tok = String(body.token ?? '').trim();
    if (tok.length > 300 || /\s/.test(tok)) throw new HttpError(400, 'That access token doesn’t look right.');
    if (tok) app.vault.set(ntfyVaultKey(app.companionId), tok);
    else app.vault.delete(ntfyVaultKey(app.companionId));
  }
  app.settings.update({ ntfy: next });
  return ntfyView(app);
}

export interface NtfyMessage {
  title: string;
  message: string;
  priority?: 1 | 2 | 3 | 4 | 5;
  tags?: string[];
  /** T212 P7: the page a tap opens (this server's public address only). */
  click?: string;
  /** T212 P7: buttons (ntfy "view" opens a page; "http" posts the one-time phone token to /api/phone/act). */
  actions?: NtfyAction[];
}

export type NtfyAction = { action: 'view'; label: string; url: string; clear?: boolean } | { action: 'http'; label: string; url: string; method: 'POST'; headers: Record<string, string>; body: string; clear?: boolean };

export type NtfyResult = { ok: true } | { ok: false; why: 'off' | 'paused' | 'refused' | 'unreachable'; status?: number };

/** One message to her topic (JSON publishing, so any language's letters arrive as they are). */
export async function ntfySend(app: AppContext, m: NtfyMessage, o: { force?: boolean; fetch?: typeof fetch } = {}): Promise<NtfyResult> {
  const s = app.settings.get().ntfy ?? {};
  if ((!s.on && !o.force) || !s.topic || !TOPIC.test(s.topic)) return { ok: false, why: 'off' };
  const base = serverUrl(s.server);
  if (!base) return { ok: false, why: 'off' };
  if (privateLocalOn() && !atHome(base)) return { ok: false, why: 'paused' };
  const token = app.vault.get(ntfyVaultKey(app.companionId));
  const body = JSON.stringify({ topic: s.topic, title: m.title.slice(0, 120), message: m.message.slice(0, 1000), ...(m.priority ? { priority: m.priority } : {}), ...(m.tags?.length ? { tags: m.tags.slice(0, 5) } : {}), ...(m.click ? { click: m.click } : {}), ...(m.actions?.length ? { actions: m.actions.slice(0, 3) } : {}) });
  const init: RequestInit = { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) };
  try {
    const res = o.fetch ? await o.fetch(`${base}/`, init) : await netFetchPeer(`${base}/`, init, atHome(base));
    await res.arrayBuffer().catch(() => undefined);
    return res.ok ? { ok: true } : { ok: false, why: 'refused', status: res.status };
  } catch (err) {
    return isPrivateLocalError(err) ? { ok: false, why: 'paused' } : { ok: false, why: 'unreachable' };
  }
}

const oneLine = (s: string, n = 300) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Her own messages (reminders, things she starts, a finished job), never her replies, partners' or private chats. */
export async function ntfyOnEvent(app: AppContext, ev: HubEvent, persona: string, redact: (s: string) => string = (s) => s): Promise<NtfyResult | undefined> {
  if (ev.type !== 'message' || ev.reason === 'reply' || ev.message.role !== 'assistant') return undefined;
  if (app.settings.get().ntfy?.on !== true) return undefined;
  const conv = app.store.getConversation(ev.conversationId);
  if (!conv || conv.partner || conv.private) return undefined;
  const s = app.settings.get();
  const reminder = ev.reason === 'reminder';
  const message = s.ntfy?.preview === true ? oneLine(redact(ev.message.content)) : reminder ? trOwner('You have a reminder.', s) : trOwner('{name} sent you a message.', s, { name: persona });
  return ntfySend(app, { title: reminder ? `⏰ ${persona}` : persona, message, priority: reminder ? 4 : 3, tags: reminder ? ['alarm_clock'] : ['speech_balloon'] });
}

/** Her notes for him (the same ones the app's notifications get): title always, text only with the preview on. */
export async function ntfyNote(app: AppContext, title: string, text: string, redact: (s: string) => string = (s) => s, o: NtfyNoteActs = {}): Promise<NtfyResult | undefined> {
  const s = app.settings.get();
  if (s.ntfy?.on !== true) return undefined;
  const extra = ntfyActions(app, o);
  return ntfySend(app, { title: oneLine(title, 120), message: s.ntfy?.preview === true ? oneLine(redact(text)) : trOwner('Open the app to see it.', s), priority: 3, tags: ['bell'], ...extra });
}

/** T212 P7: what a note may carry so it can be answered from the phone (src/push.ts notifyOwner). */
export interface NtfyNoteActs {
  conv?: string;
  /** A one-time phone token (src/phone-actions.ts mint) and its buttons. */
  act?: { token: string; acts: readonly string[] };
  /** This server's public address (SARA_PUBLIC_URL); read from the environment when left out. */
  publicUrl?: string | null;
}

/**
 * T212 P7 (docs/PHONE.md "Approve from ntfy"): a tap opens the chat (or the Runs and approvals place)
 * on this server's public address, and a plain approval card gets Approve / Decline buttons that post
 * its one-time token to /api/phone/act. The buttons only go to an ntfy server at home or a topic with
 * an access token: on a public server without a token the topic name is the only lock, so there it is
 * just the link (he approves in the app, signed in on this device).
 */
export function ntfyActions(app: AppContext, o: NtfyNoteActs): Pick<NtfyMessage, 'click' | 'actions'> {
  const pub = publicOrigin(o.publicUrl === undefined ? process.env.SARA_PUBLIC_URL : o.publicUrl);
  if (!pub) return {};
  const s = app.settings.get();
  const click = o.conv ? `${pub}/#c=${encodeURIComponent(o.conv)}` : `${pub}/#view=runs`;
  const base = serverUrl(s.ntfy?.server);
  const locked = Boolean(base && (atHome(base) || app.vault.get(ntfyVaultKey(app.companionId))));
  const actions: NtfyAction[] = [];
  if (o.act && locked) {
    for (const a of o.act.acts.filter((x) => x === 'approve' || x === 'decline').slice(0, 2)) {
      actions.push({ action: 'http', label: trOwner(a === 'approve' ? 'Approve' : 'Decline', s), url: `${pub}/api/phone/act`, method: 'POST', headers: { authorization: `Bearer ${o.act.token}`, 'content-type': 'application/json', 'x-sara-companion': app.companionId ?? 'main' }, body: JSON.stringify({ action: a }), clear: true });
    }
  }
  if (o.act) actions.push({ action: 'view', label: trOwner('Open', s), url: `${pub}/#view=runs` });
  return { click, ...(actions.length ? { actions } : {}) };
}

/** A usable public origin (http on a home name or https; never loopback, never with a user name). */
function publicOrigin(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const p = new URL(String(u).trim());
    const h = p.hostname.replace(/^\[|\]$/g, '');
    if (p.username || p.password || isLoopbackHost(h)) return null;
    if (p.protocol === 'https:' || (p.protocol === 'http:' && (isLanHost(h) || HOME_NAME.test(h) || isPrivateAddress(h)))) return p.origin;
    return null;
  } catch {
    return null;
  }
}

/** The Test button: one message that says it is a test (sent even before she is switched on). */
export async function ntfyTest(app: AppContext, o: { fetch?: typeof fetch } = {}): Promise<NtfyResult> {
  const s = app.settings.get();
  return ntfySend(app, { title: app.persona.name, message: trOwner('A test from {name}. Notifications arrive here.', s, { name: app.persona.name }), priority: 3, tags: ['white_check_mark'] }, { force: true, ...o });
}
