// Connections: Google, Home Assistant, chat bridges, Alexa, other apps, reports, the event stream.
// Moved from src/server.ts unchanged (wave 3); shared state comes from the RouteCtx (src/routes/context.ts).
import { CalLinkError } from '../calendar-links.ts';
import { randomBytes } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { alexaModel } from '../alexa.ts';
import { botHourlyCapOf, botTurnLimitOf, cleanBotList, discordSettings } from '../bridges/discord.ts';
import { cleanServers } from '../bridges/discord-servers.ts';
import { APP_NAMES, botVaultOf, TOKEN_TAKEN, tokenUsedBy } from '../bridges/own-bots.ts';
import { cleanDiscordIds, cleanTelegramIds } from '../bridges/rules.ts';
import { telegramSettings } from '../bridges/telegram.ts';
import { cleanGroups, groupInviteUrl } from '../bridges/telegram-groups.ts';
import { listRooms } from '../bridges/keepup.ts';
import { chatsSettings, COMMAND_WORDS, commandTable } from '../bridges/commands.ts';
import { conversationFiles, expireShared, mediaCounts, mediaSettings, progressSettings, QUOTAS, roomFlags, setRoomFlag, sharedFile } from '../bridges/media.ts';
import { TEST_PICTURE } from '../bridges/test-picture.ts';
import { pdfHeaders, sendView, sniffMedia, textViewPage, viewAllowed, viewerNet, viewKind } from '../documents/viewer.ts';
import { cheapRoute } from '../cheap.ts';
import { CAP_MAX, CAP_MIN, titleSettings, titleUsage } from '../titles.ts';
import type { TurnOptions } from '../chat.ts';
import { SESSION_COOKIE } from '../auth.ts';
import { as400, cookies, fromPhoneApp, HttpError, readJson, safeDecode, SECURITY_HEADERS, send } from '../http.ts';
import { appLanguage, en, trOwner } from '../i18n.ts';
import { policy } from '../policy-profile.ts';
import { netFetch, privateLocalOn } from '../net-guard.ts';
import { cleanOrigins, otherAppsSettings } from '../other-apps.ts';
import { cleanPresence, morningTodayView, PRESENCE_KINDS, presenceSettings } from '../presence.ts';
import { DEFAULT_REPORT_INBOX, REASON_LABELS, validReason } from '../reports.ts';
import { disclosureText } from '../safety.ts';
import { adultModeOn } from '../settings.ts';
import { clearTodayCache, todayChanged } from '../today.ts';
import { IMAP_PRESETS } from '../mail/presets.ts';
import { explainSignIn } from '../mail/explain.ts';
import { getLayout } from '../today-layout.ts';
import { ACTION_WORDS, RECONNECT_TEXT } from '../gmail-organize.ts';
import { sceneAllowed, ENTITY_ID, haCall, switchPlan } from '../home-switch.ts';
import { cleanHomeUrl, HOME_VAULT, type HaState } from '../tools/home.ts';
import { discoverHome } from '../home-discover.ts';
import { cleanVoice, testHome, voiceItems, voiceList } from '../home-voice.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';
import { realOf } from '../companion-access.ts';

/** Hardening M4: the channel of the conversations the Home Assistant integration makes. */
export const HA_CHANNEL = 'home-assistant';

export function createConnectionsRoutes(ctx: RouteCtx): RouteHandler {
  const { alexa, app, auth, ctxOf, demoOwner, opts, spaceId, visitorKey, webRoot } = ctx;
  /** Push channel: reminders, proactive messages, planner/memory changes. */
  function streamEvents(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive', ...SECURITY_HEADERS });
    res.write(': connected\n\n');
    const write = (chunk: string) => {
      if (!res.destroyed && !res.writableEnded) res.write(chunk);
    };
    const me = app.companionId ?? 'main';
    // EC24: a helper prompt goes only to the browser sign-ins switched on as helper devices.
    const session = auth.sessionId(cookies(req)[SESSION_COOKIE]);
    const off = app.events?.subscribeAll((ev) => {
      if (ev.type === 'helper') {
        if (ev.companion && ev.companion !== me) return;
        if (!app.phoneHelper?.isDevice(session)) return;
        return write(`event: helper\ndata: ${JSON.stringify(ev)}\n\n`);
      }
      // Phase 31: another companion's message or call shows as a notice (switch to her to see it).
      if (ev.companion && ev.companion !== me && ev.type !== 'planner' && ev.type !== 'board') {
        if (ev.type !== 'message' && ev.type !== 'ring') return;
        const other = opts.companions?.get(ev.companion);
        if (!other) return;
        const note = { companion: ev.companion, name: other.app.persona.name, kind: ev.type, ...(ev.type === 'ring' ? { ring: ev.ring } : { conversationId: ev.conversationId, messageId: ev.message.id, role: ev.message.role, preview: ev.message.role === 'assistant' ? other.app.redactor.redact(ev.message.content).slice(0, 140) : '' }) };
        return write(`event: other\ndata: ${JSON.stringify(note)}\n\n`);
      }
      const out = ev.type === 'message' ? { ...ev, message: { ...ev.message, ...(ev.message.meta ? { meta: app.redactor.redactValue(ev.message.meta) } : {}) } } : ev;
      write(`event: ${ev.type}\ndata: ${JSON.stringify(out)}\n\n`);
    });
    const heartbeat = setInterval(() => write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      off?.();
    });
  }
  return async (req, res, method, parts) => {
    const [a, b, c] = parts;
    if (a === 'events' && !b && method === 'GET') return streamEvents(req, res);

    // Phase 107 (CH1): chat commands: the table per place, the switches, and the menus' state.
    if (a === 'chats' && b === 'commands' && !c) {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const view = () => ({
        commands: commandTable(),
        words: COMMAND_WORDS,
        settings: chatsSettings(app),
        menus: { telegram: app.bridges?.telegram ? { ...app.bridges.telegram.status().menu, running: app.bridges.telegram.status().running } : null, discord: app.bridges?.discord ? { ...app.bridges.discord.status().menu, running: app.bridges.discord.status().running } : null },
      });
      if (method === 'GET') return send(res, 200, view());
      if (method === 'PUT') {
        const body = await readJson(req);
        const cur = app.settings.get().chats ?? {};
        const before = chatsSettings(app);
        app.settings.update({
          chats: {
            ...cur,
            commands: { ...cur.commands, ...(body.native !== undefined ? { native: Boolean(body.native) } : {}), ...(body.namePrefix !== undefined ? { namePrefix: Boolean(body.namePrefix) } : {}) },
            ...(body.offerNew !== undefined ? { offerNew: Boolean(body.offerNew) } : {}),
          },
        });
        // Menus on or off: set (or clear) them now; nothing else restarts the bridges.
        if (chatsSettings(app).native !== before.native) await Promise.all([app.bridges?.telegram?.registerMenus(), app.bridges?.discord?.registerMenus()].map((p) => p?.catch(() => undefined)));
        return send(res, 200, view());
      }
    }
    // Phase 116 (BR2 §5.5): Settings → You → While she's working (the default, the queue's size, side questions).
    if (a === 'chats' && b === 'while-busy' && !c) {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const { whileBusySettings, QUEUE_MAX_CHOICES, BTW_CAP_CHOICES } = await import('../pending.ts');
      const { ledgerOf } = await import('../cheap.ts');
      const { LOOP_REPEATS } = await import('../loop-guard.ts');
      const view = () => {
        const w = whileBusySettings(app);
        let used = 0;
        try {
          used = ledgerOf(app).get('btw').runs;
        } catch {
          /* no ledger yet */
        }
        return { settings: w, choices: { queueMax: QUEUE_MAX_CHOICES, btwCap: BTW_CAP_CHOICES }, today: { btw: used }, loopGuard: { repeats: LOOP_REPEATS }, owner: !opts.member };
      };
      if (method === 'GET') return send(res, 200, view());
      if (method === 'PUT') {
        if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
        const body = await readJson(req);
        const cur = app.settings.get().chats ?? {};
        const was = whileBusySettings(app);
        const q = Number(body.queueMax);
        const cap = Number(body.btwCap);
        app.settings.update({
          chats: {
            ...cur,
            whileBusy: body.whileBusy === 'queue' || body.whileBusy === 'steer' || body.whileBusy === 'interrupt' ? body.whileBusy : was.whileBusy,
            queueMax: (QUEUE_MAX_CHOICES as readonly number[]).includes(q) ? q : was.queueMax,
            btw: { model: body.btwModel === 'local' || body.btwModel === 'quick' ? body.btwModel : was.btw.model, dailyCap: (BTW_CAP_CHOICES as readonly number[]).includes(cap) ? cap : was.btw.dailyCap },
          } as never,
        });
        return send(res, 200, view());
      }
    }
    // Phase 109 (CH3): titles that grow (Settings → You → Session titles): the switches, today's use, the model.
    if (a === 'chats' && b === 'titles') {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const view = () => {
        const ts = titleSettings(app);
        const probe = { id: '', title: '', providerId: null, model: null, workspace: 'main', mode: 'chat' as const, private: false, channel: 'web', channelKey: null, partner: null, projectId: null, archivedAt: null, tags: [], createdAt: '', updatedAt: '' };
        const [route] = cheapRoute(app, probe, ts.model, 'titles');
        const [local] = cheapRoute(app, probe, 'local', 'titles');
        return { settings: ts, limits: { min: CAP_MIN, max: CAP_MAX }, today: titleUsage(app), model: route ? { label: route.provider.config.label, model: route.model, local: Boolean(local && local.provider.config.id === route.provider.config.id && local.model === route.model) } : null, localModel: local ? { label: local.provider.config.label, model: local.model } : null, owner: !opts.member };
      };
      if (!c && method === 'GET') return send(res, 200, view());
      if (!c && method === 'PUT') {
        if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
        const body = await readJson(req);
        const cur = app.settings.get().chats ?? {};
        const was = titleSettings(app);
        const cap = Number(body.dailyCap);
        app.settings.update({
          chats: {
            ...cur,
            titles: {
              auto: body.auto !== undefined ? Boolean(body.auto) : was.auto,
              model: body.model === 'quick' || body.model === 'local' ? body.model : was.model,
              dailyCap: body.dailyCap !== undefined && Number.isFinite(cap) ? Math.min(CAP_MAX, Math.max(CAP_MIN, Math.round(cap))) : was.dailyCap,
            },
          },
        });
        return send(res, 200, view());
      }
      if (c === 'retitle-all' && method === 'POST') {
        if (!app.titles) throw new HttpError(400, 'Titles are not available here.');
        const r = await app.titles.retitleAll();
        return send(res, 200, { ...r, today: titleUsage(app) });
      }
    }
    // Phase 115 (BR1 §4.12, §4.13): pictures and files in chat apps, and the progress message.
    if (a === 'chats' && b === 'media' && !c) {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const view = () => ({ media: mediaSettings(app), progress: progressSettings(app), today: mediaCounts(app), quotas: QUOTAS });
      if (method === 'GET') return send(res, 200, view());
      if (method === 'PUT') {
        if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
        const body = await readJson(req);
        const cur = (app.settings.get().chats ?? {}) as Record<string, unknown>;
        const m = mediaSettings(app);
        const p = progressSettings(app);
        const bm = (body.media ?? {}) as Record<string, unknown>;
        const bp = (body.progress ?? {}) as Record<string, unknown>;
        const one = <T>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
        app.settings.update({
          chats: {
            ...cur,
            media: {
              send: bm.send !== undefined ? Boolean(bm.send) : m.send,
              photosFromOthers: one(bm.photosFromOthers, ['off', 'describe'] as const, m.photosFromOthers),
              proof: bm.proof !== undefined ? Boolean(bm.proof) : m.proof,
              keepOthersDays: one(Number(bm.keepOthersDays), [1, 7, 30], m.keepOthersDays),
              sentKeepDays: one(Number(bm.sentKeepDays), [7, 30, 90], m.sentKeepDays),
            },
            progress: {
              on: bp.on !== undefined ? Boolean(bp.on) : p.on,
              apps: { ...p.apps, ...Object.fromEntries((['telegram', 'discord', 'plugins'] as const).filter((k) => (bp.apps as Record<string, unknown> | undefined)?.[k] !== undefined).map((k) => [k, Boolean((bp.apps as Record<string, unknown>)[k])])) },
              where: one(bp.where, ['private', 'work'] as const, p.where),
              afterSeconds: one(Number(bp.afterSeconds), [5, 10, 20, 30], p.afterSeconds),
              final: one(bp.final, ['summary', 'delete'] as const, p.final),
            },
          } as never,
        });
        return send(res, 200, view());
      }
    }
    // Phase 115: one room's own choices (Look at pictures here, Progress here; null = the global value).
    if (a === 'chats' && b === 'rooms' && c && method === 'PUT') {
      if (opts.demo || opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
      const [bridge, ...rest] = safeDecode(c).split(':');
      const key = rest.join(':');
      if (!/^(telegram|discord|plugin-[a-z0-9-]+)$/.test(bridge) || !/^[\w@.:+-]{1,80}$/.test(key)) throw new HttpError(400, 'Which room?');
      const body = await readJson(req);
      const flag = (v: unknown) => (v === null || v === 'default' ? null : Boolean(v));
      if (body.photosFromOthers !== undefined) setRoomFlag(app, bridge, key, 'photos_from_others', flag(body.photosFromOthers));
      if (body.progress !== undefined) setRoomFlag(app, bridge, key, 'progress', flag(body.progress));
      return send(res, 200, roomFlags(app, bridge, key));
    }
    if (a === 'chats' && b === 'rooms' && c && method === 'GET') {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const [bridge, ...rest] = safeDecode(c).split(':');
      return send(res, 200, roomFlags(app, bridge, rest.join(':')));
    }
    // T90: a file she shared, in the chat's viewer panel (src/documents/viewer.ts), and its internet switch.
    if (a === 'files' && b && (c === 'view' || c === 'net')) {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const row = sharedFile(app, safeDecode(b));
      if (!row || !app.store.getConversation(row.conversationId)) throw new HttpError(404, 'That file is not here.');
      if (c === 'net' && method === 'GET') return send(res, 200, { net: viewerNet(app).get(`file:${row.id}`) });
      if (c === 'net' && method === 'PUT') {
        const body = await readJson(req);
        return send(res, 200, { net: viewerNet(app).set(`file:${row.id}`, body.on === true, app.now().toISOString()) });
      }
      if (c === 'view' && method === 'GET') {
        if (!viewAllowed(app, new URL(req.url ?? '/', 'http://x').searchParams.get('c'), row.conversationId)) throw new HttpError(404, 'That file is not here.');
        if (row.status !== 'ok' || !row.path || !existsSync(row.path)) throw new HttpError(410, 'That file is no longer kept.');
        const name = row.name ?? 'file';
        const kind = viewKind(name);
        const size = statSync(row.path).size;
        if (kind === 'pdf') {
          res.writeHead(200, pdfHeaders(name, size));
          return void createReadStream(row.path).pipe(res);
        }
        if (size > 4 * 1024 * 1024) throw new HttpError(413, 'That file is too big to show here. Download it to open it.');
        if (kind === 'html') return sendView(res, readFileSync(row.path).toString('utf8'), { run: true, net: viewerNet(app).get(`file:${row.id}`) });
        if (kind === 'md' || kind === 'csv' || kind === 'text') return sendView(res, textViewPage(name, readFileSync(row.path).toString('utf8'), kind), { run: false });
        throw new HttpError(415, 'This kind of file opens after you download it.');
      }
      throw new HttpError(405, 'Not allowed');
    }
    // Phase 115 (§4.12): a file she shared (a download), and removing its bytes now. T90: ?inline=1 shows a
    // picture, video or audio file in the chat itself, by what its bytes are (never by its name), with byte ranges.
    if (a === 'files' && b && !c) {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const row = sharedFile(app, safeDecode(b));
      // Only files of this companion's (and person's) own conversations.
      if (!row || !app.store.getConversation(row.conversationId)) throw new HttpError(404, 'That file is not here.');
      if (method === 'DELETE') {
        expireShared(app, row.id);
        return send(res, 200, { ok: true, status: 'expired' });
      }
      if (method === 'GET') {
        if (row.status !== 'ok' || !row.path || !existsSync(row.path)) throw new HttpError(410, 'That file is no longer kept.');
        const name = (row.name ?? 'file').replace(/["\\\r\n]/g, '_');
        if (new URL(req.url ?? '/', 'http://x').searchParams.get('inline') === '1') {
          const head = Buffer.alloc(64);
          const fd = openSync(row.path, 'r');
          try {
            readSync(fd, head, 0, 64, 0);
          } finally {
            closeSync(fd);
          }
          const mime = sniffMedia(head);
          if (!mime) throw new HttpError(415, 'This kind of file opens after you download it.');
          const size = statSync(row.path).size;
          const headers = { ...SECURITY_HEADERS, 'content-type': mime, 'content-disposition': `inline; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"`, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' };
          const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
          if (range && (range[1] || range[2])) {
            const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
            const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
            if (start >= size || start > end) {
              res.writeHead(416, { ...SECURITY_HEADERS, 'content-range': `bytes */${size}` });
              return void res.end();
            }
            res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) });
            return void createReadStream(row.path, { start, end }).pipe(res);
          }
          res.writeHead(200, { ...headers, 'content-length': String(size) });
          return void createReadStream(row.path).pipe(res);
        }
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
        return void createReadStream(row.path).pipe(res);
      }
    }
    if (a === 'conversations' && b && c === 'files' && method === 'GET') {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const id = safeDecode(b);
      if (!app.store.getConversation(id)) throw new HttpError(404, 'Conversation not found.');
      return send(res, 200, { files: conversationFiles(app, id).map((r) => ({ id: r.id, direction: r.direction, bridge: r.bridge, sender: r.sender, kind: r.kind, name: r.kind === 'file' ? r.name : null, bytes: r.bytes, status: r.status, reason: r.reason, createdAt: r.createdAt, kept: r.status === 'ok' && (r.kind === 'file' ? Boolean(r.path) : Boolean(r.uploadId)), uploadId: r.sender !== 'person' && r.kind !== 'file' ? r.uploadId : null })) });
    }
    if (a === 'bridges' && (b === 'telegram' || b === 'discord') && c === 'test-picture' && method === 'POST') {
      if (opts.demo || opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
      const br = b === 'telegram' ? app.bridges?.telegram : app.bridges?.discord;
      if (!br?.status().running) throw new HttpError(400, 'Connect the bot first, then try again.');
      try {
        await br.testPicture(TEST_PICTURE);
      } catch (err) {
        throw new HttpError(502, "Couldn't send the test picture: {reason}", { params: { reason: app.redactor.redact((err as Error).message).slice(0, 200) } });
      }
      return send(res, 200, { ok: true });
    }
    if (a === 'chats' && b === 'menus' && !c && method === 'POST') {
      if (opts.demo) throw new HttpError(404, 'Not here.');
      const body = await readJson(req);
      const bridge = body.bridge === 'discord' ? app.bridges?.discord : body.bridge === 'telegram' ? app.bridges?.telegram : undefined;
      if (!bridge) throw new HttpError(400, 'Which bridge? Telegram or Discord.');
      if (!bridge.status().running) throw new HttpError(400, 'Connect the bot first, then set its menu.');
      const r = await bridge.registerMenus(true);
      return send(res, r.ok ? 200 : 502, { ...r, menu: bridge.status().menu });
    }

    if (a === 'bridges' && b === 'discord') {
      const dc = app.bridges?.discord;
      if (!dc) throw new HttpError(404, 'Discord bridge is not available');
      const view = () => {
        const s = discordSettings(app);
        return {
          ...dc.status(),
          enabled: s.enabled,
          allowServers: s.allowServers,
          mirror: s.mirror,
          linked: Boolean(s.ownerUserId),
          linkedId: s.ownerUserId ?? null,
          ownerUserIds: s.ownerUserIds ?? [],
          ownerWorkInServers: s.ownerWorkInServers === true,
          answerName: s.answerName === true,
          answerEveryone: s.answerEveryone === true,
          answerBots: s.answerBots === true,
          botAllowList: s.botAllowList ?? [],
          botTurnLimit: botTurnLimitOf(s),
          botHourlyCap: botHourlyCapOf(s),
          // T205: each server's own setup, the servers her bot is in now, and the link that adds it to another.
          servers: s.servers ?? [],
          ...(dc.servers?.() ?? { guilds: [], invite: null }),
          // Adult channels are part of Adult mode: only while it's on, and never in the phone and desktop apps.
          ...(fromPhoneApp(req) || !adultModeOn(app.settings.get()) ? {} : { nsfwChannelIds: s.nsfwChannelIds ?? [] }),
          hasToken: Boolean(app.vault.get(botVaultOf(app, 'discord'))),
          // T87: whose bot this is (each companion has her own).
          companion: app.persona.name,
        };
      };
      if (!c && method === 'GET') return send(res, 200, await view());
      if (!c && method === 'PUT') {
        const body = await readJson(req);
        let tokenChanged = false;
        // C15: a channel token from a remote device asks the owner first.
        if (typeof body.token === 'string') ctx.askFirst(req, 'channel-token');
        if (typeof body.token === 'string') {
          const t = body.token.trim();
          if (t && !/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(t)) throw new HttpError(400, 'That does not look like a Discord bot token.');
          // T87: her own bot: a token another companion already has is refused, naming her.
          const other = t ? tokenUsedBy(app, 'discord', t) : undefined;
          if (other) throw new HttpError(409, TOKEN_TAKEN, { params: { name: other.persona.name, app: APP_NAMES.discord } });
          const key = botVaultOf(app, 'discord');
          if (t !== (app.vault.get(key) ?? '')) tokenChanged = true;
          t ? app.vault.set(key, t) : app.vault.delete(key);
        }
        const cur = discordSettings(app);
        // T205: a change to the servers list is read per message: it never reconnects the bot.
        const botPart = () => JSON.stringify({ ...(app.settings.get().discord ?? {}), servers: undefined });
        const before = botPart();
        app.settings.update({
          discord: {
            ...cur,
            ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
            ...(body.allowServers !== undefined ? { allowServers: Boolean(body.allowServers) } : {}),
            ...(body.mirror !== undefined ? { mirror: Boolean(body.mirror) } : {}),
            ...(body.ownerUserIds !== undefined ? { ownerUserIds: cleanDiscordIds(body.ownerUserIds) } : {}),
            ...(body.ownerWorkInServers !== undefined ? { ownerWorkInServers: Boolean(body.ownerWorkInServers) } : {}),
            ...(body.answerName !== undefined ? { answerName: Boolean(body.answerName) } : {}),
            ...(body.answerEveryone !== undefined ? { answerEveryone: Boolean(body.answerEveryone) } : {}),
            ...(body.answerBots !== undefined ? { answerBots: Boolean(body.answerBots) } : {}),
            ...(body.botAllowList !== undefined ? { botAllowList: cleanBotList(body.botAllowList) } : {}),
            ...(body.botTurnLimit !== undefined ? { botTurnLimit: botTurnLimitOf({ ...cur, botTurnLimit: Number(body.botTurnLimit) }) } : {}),
            ...(body.botHourlyCap !== undefined ? { botHourlyCap: botHourlyCapOf({ ...cur, botHourlyCap: Number(body.botHourlyCap) }) } : {}),
            ...(body.nsfwChannelIds !== undefined && !fromPhoneApp(req) && adultModeOn(app.settings.get()) ? { nsfwChannelIds: cleanDiscordIds(body.nsfwChannelIds) } : {}),
            ...(body.unlink === true ? { ownerUserId: undefined } : {}),
            ...(body.servers !== undefined ? { servers: cleanServers(body.servers) } : {}),
          },
        });
        // H1: only a change to the bot's own settings reconnects it (autosave elsewhere must not drop the gateway).
        if (tokenChanged || botPart() !== before) await dc.restart();
        return send(res, 200, await view());
      }
      // T206: Settings → Discord → Servers: where she can post in a server, and a test message in one channel.
      if (c === 'servers' && /^\d{5,25}$/.test(parts[3] ?? '') && parts[4] === 'check' && method === 'POST') {
        if (!dc.status().running) throw new HttpError(400, 'Turn Discord on and save a bot token first.');
        try {
          return send(res, 200, await dc.checkServer(parts[3]!));
        } catch (err) {
          throw new HttpError(502, "Discord didn't answer: {error}", { params: { error: (err as Error).message } });
        }
      }
      if (c === 'servers' && /^\d{5,25}$/.test(parts[3] ?? '') && parts[4] === 'test' && method === 'POST') {
        if (!dc.status().running) throw new HttpError(400, 'Turn Discord on and save a bot token first.');
        const body = await readJson(req);
        const channelId = String(body.channelId ?? '');
        if (!/^\d{5,25}$/.test(channelId)) throw new HttpError(400, 'Which channel?');
        return send(res, 200, await dc.testPost(parts[3]!, channelId).catch((err: Error) => ({ ok: false, why: err.message })));
      }
      if (c === 'link' && method === 'POST') {
        const st = dc.status();
        if (!st.running) throw new HttpError(400, st.error ? `Discord isn't connected: ${st.error}` : 'Turn Discord on and save a bot token first.');
        return send(res, 200, { code: dc.newLinkCode(), bot: st.bot });
      }
    }

    if (a === 'bridges' && b === 'telegram') {
      const tg = app.bridges?.telegram;
      if (!tg) throw new HttpError(404, 'Telegram bridge is not available');
      const view = () => {
        const s = telegramSettings(app);
        return {
          ...tg.status(),
          enabled: s.enabled,
          allowOthers: s.allowOthers,
          mirror: s.mirror,
          linked: Boolean(s.ownerChatId),
          linkedId: s.ownerChatId ?? null,
          ownerUserIds: s.ownerUserIds ?? [],
          ownerWorkInGroups: s.ownerWorkInGroups === true,
          answerName: s.answerName === true,
          answerEveryone: s.answerEveryone === true,
          ...(fromPhoneApp(req) || !adultModeOn(app.settings.get()) ? {} : { nsfwChatIds: s.nsfwChatIds ?? [] }),
          // T206: each group's own setup, the groups she has been in (Telegram can't list them; her rooms can), and the add-to-group link.
          groups: s.groups ?? [],
          seenGroups: listRooms(app).filter((r) => r.bridge === 'telegram' && r.pausedReason !== 'left').map((r) => ({ id: r.key, name: r.title })),
          invite: groupInviteUrl(tg.status().bot),
          hasToken: Boolean(app.vault.get(botVaultOf(app, 'telegram'))),
          // T87: whose bot this is (each companion has her own).
          companion: app.persona.name,
        };
      };
      if (!c && method === 'GET') return send(res, 200, await view());
      if (!c && method === 'PUT') {
        const body = await readJson(req);
        let tokenChanged = false;
        // C15: a channel token from a remote device asks the owner first.
        if (typeof body.token === 'string') ctx.askFirst(req, 'channel-token');
        if (typeof body.token === 'string') {
          const t = body.token.trim();
          if (t && !/^\d{5,}:[\w-]{30,}$/.test(t)) throw new HttpError(400, 'That does not look like a bot token from @BotFather.');
          // T87: her own bot: a token another companion already has is refused, naming her.
          const other = t ? tokenUsedBy(app, 'telegram', t) : undefined;
          if (other) throw new HttpError(409, TOKEN_TAKEN, { params: { name: other.persona.name, app: APP_NAMES.telegram } });
          const key = botVaultOf(app, 'telegram');
          if (t !== (app.vault.get(key) ?? '')) tokenChanged = true;
          t ? app.vault.set(key, t) : app.vault.delete(key);
        }
        const cur = telegramSettings(app);
        // T206: a change to the groups list is read per message: it never restarts the bot.
        const botPart = () => JSON.stringify({ ...(app.settings.get().telegram ?? {}), groups: undefined });
        const before = botPart();
        app.settings.update({
          telegram: {
            ...cur,
            ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
            ...(body.allowOthers !== undefined ? { allowOthers: Boolean(body.allowOthers) } : {}),
            ...(body.mirror !== undefined ? { mirror: Boolean(body.mirror) } : {}),
            ...(body.ownerUserIds !== undefined ? { ownerUserIds: cleanTelegramIds(body.ownerUserIds).filter((n) => n > 0) } : {}),
            ...(body.ownerWorkInGroups !== undefined ? { ownerWorkInGroups: Boolean(body.ownerWorkInGroups) } : {}),
            ...(body.answerName !== undefined ? { answerName: Boolean(body.answerName) } : {}),
            ...(body.answerEveryone !== undefined ? { answerEveryone: Boolean(body.answerEveryone) } : {}),
            ...(body.nsfwChatIds !== undefined && !fromPhoneApp(req) && adultModeOn(app.settings.get()) ? { nsfwChatIds: cleanTelegramIds(body.nsfwChatIds).filter((n) => n < 0) } : {}),
            ...(body.unlink === true ? { ownerChatId: undefined } : {}),
            ...(body.groups !== undefined ? { groups: cleanGroups(body.groups) } : {}),
          },
        });
        if (tokenChanged || botPart() !== before) await tg.restart();
        return send(res, 200, await view());
      }
      if (c === 'link' && method === 'POST') {
        const st = tg.status();
        if (!st.running) throw new HttpError(400, st.error ? `Telegram isn't connected: ${st.error}` : 'Turn Telegram on and save a bot token first.');
        return send(res, 200, { code: tg.newLinkCode(), bot: st.bot });
      }
    }
    /** M1: Undo of a change in an Outlook or IMAP mailbox (the result card's and Today's button; /api/google/undo/m_… too). */
    const mailUndo = async (c: string) => {
      const accts = app.mailAccounts;
      const mo = app.mailOrganizer;
      if (!accts || !mo) throw new HttpError(404, 'Not available');
      const problem = mo.undoProblem(c);
      if (problem) throw new HttpError(409, problem);
      const r = mo.get(c)!;
      const account = accts.list().find((x) => x.id === r.accountId);
      if (!account) throw new HttpError(409, 'That mailbox was removed, so the change can no longer be undone.');
      try {
        const p = accts.provider(account.id);
        const out = await mo.execute(`Mail: undo on ${r.count.toLocaleString('en-US')} emails`, r.count, r.conversationId ?? undefined, undefined, (signal, progress) => mo.undo(c, account, p, { ...(signal ? { signal } : {}), progress }), { action: r.action });
        const done = /^\[gmail-result (\{.*\})\]$/m.exec(out.text);
        return send(res, 200, { ...(out.job ? { job: out.job } : {}), ...(done ? (JSON.parse(done[1]) as Record<string, unknown>) : {}) });
      } catch (err) {
        throw as400(err);
      }
    };
    // M1: every mailbox (Settings → Email and calendar). Each person's own: the owner's list, or a
    // household member's own (their vault, their companions); the demo has none. Secrets go into
    // the vault and never come back out. A member can't set up the Microsoft app (the owner's), and
    // the admin's `memberMail: false` pin stops members adding or using mailboxes (removing still works).
    if (a === 'mail' && app.mailAccounts) {
      const accts = realOf(app.mailAccounts);
      const member = accts.member || Boolean(opts.member || app.member);
      const memberOff = member && !policy().memberMailOn;
      const guardOn = () => {
        if (memberOff) throw policy().refusal('memberMail');
      };
      const appOwnerOnly = () => {
        if (member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
      };
      const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : `${opts.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
      const msRedirect = `${origin}/api/mail/microsoft/callback`;
      const forget = () => {
        for (const cx of opts.companions?.all() ?? []) clearTodayCache(cx.app);
        clearTodayCache(app);
      };
      // MULTIMAIL: what each account brings (mail, calendar; CalDAV where the provider has it), the
      // combined-view choices, and whether another Google account can be added (owner, Google app saved).
      const caldavOf = (x: { id: string; kind: string; calendar: boolean; provider: string }) => (x.kind !== 'imap' ? undefined : x.calendar ? 'on' : accts.calDavUrl(x.id) ? 'can' : x.provider === 'gmail' ? 'google' : 'none');
      const gst = member ? undefined : realOf(app.google)?.status();
      const view = () => ({ accounts: accts.list().map((x) => ({ ...x, ...(caldavOf(x) ? { caldav: caldavOf(x) } : {}) })), view: accts.view(), ...(member ? {} : { googleApp: { configured: Boolean(gst?.configured), connected: Boolean(gst?.connected), multi: Boolean(app.googleAccounts), accounts: (realOf(app.googleAccounts)?.list() ?? (gst?.connected ? [{ ...gst, id: 'google' }] : [])).map((x) => ({ id: x.id, email: x.email ?? null, gmail: x.gmail, calendar: x.calendar, docs: x.docs, canOrganize: x.canOrganize })) } }), default: accts.default()?.id ?? null, ...(member ? { member: true, google: false, ...(memberOff ? { off: true } : {}) } : {}), microsoft: { configured: Boolean(accts.ms.clientId()), clientId: member ? null : (accts.ms.clientId() ?? null), redirect: msRedirect, ...(member ? { ownerApp: true } : {}) }, presets: IMAP_PRESETS.map((p) => ({ id: p.id, name: p.name, imap: p.imap, smtp: p.smtp, passwordUrl: p.passwordUrl ?? null, passwordHow: p.passwordHow, enableImap: p.enableImap ?? null, loopback: Boolean(p.loopback) })) });
      if (b === 'accounts' && !c && method === 'GET') return send(res, 200, view());
      // HANDSFREE 3a: calendars added by link (read only; the address is a secret and never comes back out).
      if (b === 'calendar-links' && accts.calendarLinks) {
        const links = accts.calendarLinks;
        if (!c && method === 'GET') return send(res, 200, { links: links.list() });
        if (!c && method === 'POST') {
          guardOn();
          const body = await readJson(req);
          try {
            const link = await links.add(String(body.name ?? ''), String(body.url ?? ''));
            forget();
            return send(res, 200, { link, links: links.list() });
          } catch (err) {
            if (err instanceof CalLinkError) throw new HttpError(err.status, err.message);
            throw err;
          }
        }
        if (c && !parts[3] && method === 'DELETE') {
          if (!links.remove(c)) throw new HttpError(404, 'Calendar link not found.');
          forget();
          return send(res, 200, { links: links.list() });
        }
      }
      if (b === 'view' && method === 'PUT') {
        guardOn();
        const body = await readJson(req);
        try {
          accts.setView({ ...(body.off !== undefined ? { off: body.off as string[] } : {}), ...(body.calendars !== undefined ? { calendars: body.calendars as Record<string, string[] | false> } : {}), ...(body.calendarDefault !== undefined ? { calendarDefault: String(body.calendarDefault ?? '') } : {}) });
        } catch (err) {
          throw as400(err);
        }
        forget();
        return send(res, 200, view());
      }
      // MULTIMAIL: every account's calendars with which ones show (Google: its calendar list; Outlook:
      // its main calendar; CalDAV: the calendars found when it was turned on).
      if (b === 'calendars' && method === 'GET') {
        const out: { id: string; address: string; kind: string; calendars: { id: string; name: string; on: boolean }[]; error?: string }[] = [];
        for (const x of accts.list()) {
          if (!x.calendar || x.problem) continue;
          const chosen = accts.chosenCalendars(x.id);
          try {
            let cals: { id: string; name: string; primary?: boolean }[] = [];
            if (x.kind === 'google') cals = (await accts.googleOf(x.id)?.calendars(AbortSignal.timeout(15_000))) ?? [];
            else if (x.kind === 'microsoft') cals = [{ id: 'default', name: 'Calendar', primary: true }];
            else cals = accts.calDavCalendars(x.id);
            out.push({ id: x.id, address: x.address, kind: x.kind, calendars: cals.map((k) => ({ id: k.primary && x.kind === 'google' ? 'primary' : k.id, name: k.name, on: chosen ? chosen.includes(k.primary && x.kind === 'google' ? 'primary' : k.id) : x.kind === 'google' ? Boolean(k.primary) : true })) });
          } catch (err) {
            out.push({ id: x.id, address: x.address, kind: x.kind, calendars: [], error: (err as Error).message.slice(0, 200) });
          }
        }
        return send(res, 200, { accounts: out, default: accts.view().calendarDefault ?? null });
      }
      if (b === 'accounts' && c && parts[3] === 'calendar' && method === 'POST') {
        guardOn();
        const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
        try {
          await accts.enableCalendar(c, typeof body.url === 'string' ? body.url : undefined, AbortSignal.timeout(30_000));
        } catch (err) {
          throw as400(err);
        }
        forget();
        return send(res, 200, view());
      }
      if (b === 'accounts' && c && parts[3] === 'calendar' && method === 'DELETE') {
        accts.disableCalendar(c);
        forget();
        return send(res, 200, view());
      }
      if (b === 'default' && method === 'PUT') {
        guardOn();
        const body = await readJson(req);
        try {
          accts.setDefault(String(body.id ?? ''));
        } catch (err) {
          throw as400(err);
        }
        forget();
        return send(res, 200, view());
      }
      if (b === 'accounts' && c && method === 'DELETE') {
        try {
          await accts.remove(c);
        } catch (err) {
          throw as400(err);
        }
        forget();
        return send(res, 200, view());
      }
      if (b === 'accounts' && c && parts[3] === 'test' && method === 'POST') {
        try {
          if (c === 'google' || /^google:\d+$/.test(c)) return send(res, 200, { ok: true, text: accts.googleOf(c)?.status().connected ? 'Gmail is connected.' : 'Gmail is not connected.' });
          const p = accts.provider(c);
          const text = await p.test(AbortSignal.timeout(30_000));
          return send(res, 200, { ok: true, text });
        } catch (err) {
          // 3.3.0 (ezplain): the reason in plain words on the page (wrong password, 2-step, IMAP off…).
          const msg = (err as Error).message.slice(0, 300);
          return send(res, 200, { ok: false, text: msg, reason: explainSignIn(msg, accts.list().find((x) => x.id === c)?.provider ?? '') });
        }
      }
      if (b === 'microsoft' && c === 'client' && method === 'PUT') {
        appOwnerOnly();
        const body = await readJson(req);
        try {
          accts.ms.setClient(String(body.clientId ?? ''), String(body.clientSecret ?? ''));
        } catch (err) {
          throw as400(err);
        }
        return send(res, 200, view());
      }
      if (b === 'microsoft' && c === 'client' && method === 'DELETE') {
        appOwnerOnly();
        accts.ms.forgetClient();
        return send(res, 200, view());
      }
      if (b === 'microsoft' && c === 'connect' && method === 'POST') {
        guardOn();
        const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
        try {
          // R6: {files: true} adds Word and Excel files (Files.ReadWrite) on Microsoft's consent page.
          return send(res, 200, { url: accts.ms.authUrl(msRedirect, typeof body.address === 'string' && /@/.test(body.address) ? body.address : undefined, { files: body.files === true }) });
        } catch (err) {
          throw as400(err);
        }
      }
      if (b === 'imap' && method === 'POST') {
        guardOn();
        const body = await readJson(req);
        let draft: ReturnType<typeof accts.imapDraft>;
        try {
          draft = accts.imapDraft({ preset: String(body.preset ?? 'other'), address: String(body.address ?? ''), password: String(body.password ?? ''), ...(body.imapHost ? { imapHost: String(body.imapHost) } : {}), ...(body.imapPort ? { imapPort: Number(body.imapPort) } : {}), ...(body.smtpHost ? { smtpHost: String(body.smtpHost) } : {}), ...(body.smtpPort ? { smtpPort: Number(body.smtpPort) } : {}), ...(body.user ? { user: String(body.user) } : {}) });
        } catch (err) {
          throw as400(err);
        }
        // Signed in to both servers before anything is saved (nothing is sent). iCloud: the
        // whole address first, then the name before @.
        let last = '';
        for (const user of draft.users) {
          const { info: tried, provider } = accts.imapDraft({ preset: String(body.preset ?? 'other'), address: draft.info.address, password: draft.password, user, ...(body.imapHost ? { imapHost: String(body.imapHost) } : {}), ...(body.imapPort ? { imapPort: Number(body.imapPort) } : {}), ...(body.smtpHost ? { smtpHost: String(body.smtpHost) } : {}), ...(body.smtpPort ? { smtpPort: Number(body.smtpPort) } : {}) });
          try {
            const text = await provider.test();
            await provider.testSmtp();
            const info = accts.saveImap({ ...tried, id: draft.info.id }, draft.password);
            forget();
            return send(res, 200, { ...view(), added: info.id, ...(info.replaced ? { replaced: true } : {}), text });
          } catch (err) {
            last = (err as Error).message;
          }
        }
        throw new HttpError(400, "Couldn't sign in: {error}", { params: { error: last.slice(0, 300) }, reason: explainSignIn(last, String(body.preset ?? 'other')), detail: last.slice(0, 300) });
      }
      if (b === 'undo' && c && method === 'POST') {
        guardOn();
        return mailUndo(c);
      }
    }
    // Phase 14: Google (Gmail + Calendar) on the owner's own Google app.
    if (a === 'google') {
      const g = realOf(app.google);
      if (!g) throw new HttpError(404, 'Not available');
      const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : `${opts.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
      const redirect = `${origin}/api/google/callback`;
      // MULTIMAIL: every Google sign-in (the first one is `google`, as before).
      const gl = realOf(app.googleAccounts);
      if (!b && method === 'GET') return send(res, 200, { ...g.status(), redirect, ...(gl ? { accounts: gl.list().map((x) => ({ id: x.id, email: x.email ?? null, gmail: x.gmail, calendar: x.calendar, docs: x.docs })) } : {}) });
      if (b === 'accounts' && c && method === 'DELETE' && gl) {
        try {
          // U1.2: through the mailbox list when there is one, so its combined-view choices and the default go too.
          await (app.mailAccounts && /^google:\d+$/.test(c) ? app.mailAccounts.remove(c) : gl.remove(c));
        } catch (err) {
          throw as400(err);
        }
        for (const cx of opts.companions?.all() ?? []) clearTodayCache(cx.app);
        clearTodayCache(app);
        return send(res, 200, { ...g.status(), accounts: gl.list().map((x) => ({ id: x.id, email: x.email ?? null, gmail: x.gmail, calendar: x.calendar, docs: x.docs })) });
      }
      if (!b && method === 'DELETE') {
        // Phase 111: every companion's Today forgets the Google parts (the first Google account; MULTIMAIL's later ones are removed under /api/google/accounts/:id).
        for (const cx of opts.companions?.all() ?? []) clearTodayCache(cx.app);
        clearTodayCache(app);
        await g.disconnect();
        return send(res, 200, g.status());
      }
      if (b === 'client' && method === 'PUT') {
        const body = await readJson(req);
        try {
          // MULTIMAIL: later sign-ins belonged to the old Google app (MAILMULTI: only when it is another app).
          if (g.setClient(String(body.clientId ?? ''), String(body.clientSecret ?? ''))) gl?.forgetExtras();
        } catch (err) {
          throw as400(err);
        }
        return send(res, 200, { ...g.status(), redirect });
      }
      if (b === 'client' && method === 'DELETE') {
        await g.disconnect();
        g.forgetClient();
        gl?.forgetExtras();
        return send(res, 200, g.status());
      }
      // Gmail organizing: the result card's Undo button (exactly the emails that change touched).
      if (b === 'undo' && c && method === 'POST' && c.startsWith('m_')) return mailUndo(c);
      if (b === 'undo' && c && method === 'POST') {
        // MULTIMAIL: a later Google account's change ('g2_…') goes back through its own organizer.
        // T88: a Gmail shared with her ('gs1_…', 'gs2_…') the same way.
        const pre = /^gs?\d{1,2}_/.exec(c)?.[0];
        const gm = pre ? app.gmailExtra?.get(pre) : app.gmail;
        if (!gm) throw new HttpError(404, 'Not available');
        if (!gm.canOrganize()) throw new HttpError(409, RECONNECT_TEXT);
        const problem = gm.undoProblem(c);
        if (problem) throw new HttpError(409, problem);
        const r = gm.get(c)!;
        const verb = ACTION_WORDS[r.action]?.verb.toLowerCase() ?? r.action;
        try {
          const out = await gm.execute(`Gmail: undo "${verb}" on ${r.count.toLocaleString('en-US')} emails`, r.count, r.conversationId ?? undefined, undefined, (signal, progress) => gm.undo(c, { ...(signal ? { signal } : {}), progress }), { action: r.action });
          const done = /^\[gmail-result (\{.*\})\]$/m.exec(out.text);
          return send(res, 200, { ...(out.job ? { job: out.job } : {}), ...(done ? (JSON.parse(done[1]) as Record<string, unknown>) : {}) });
        } catch (err) {
          throw as400(err);
        }
      }
      if (b === 'connect' && method === 'POST') {
        // R6: {docs: true} adds Docs and Sheets editing (a new Google consent page; never silently).
        const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
        try {
          // MULTIMAIL: {add: true} signs in another Google account (Google's account picker first);
          // {id} asks again for one account (e.g. to allow Docs and Sheets there).
          if (gl && (body.add === true || typeof body.id === 'string')) return send(res, 200, { url: gl.authUrl(redirect, { docs: body.docs === true, add: body.add === true, ...(typeof body.id === 'string' ? { id: body.id } : {}) }) });
          return send(res, 200, { url: g.authUrl(redirect, { docs: body.docs === true }) });
        } catch (err) {
          throw as400(err);
        }
      }
    }
    // C14: Spotify on the owner's own Spotify app (PKCE: a Client ID only).
    if (a === 'spotify') {
      const sp = realOf(app.spotify);
      if (!sp) throw new HttpError(404, 'Not available');
      const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : `${opts.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
      const redirect = `${origin}/api/spotify/callback`;
      // Spotify accepts https addresses, or plain http only on a loopback IP (127.0.0.1, not "localhost").
      const redirectOk = /^https:\/\//.test(redirect) || /^http:\/\/(127\.0\.0\.1|\[::1\])(:\d+)?\//.test(redirect);
      const view = () => ({ ...sp.status(), redirect, redirectOk });
      const flags = (body: Record<string, unknown>) => ({ ...(typeof body.playback === 'boolean' ? { playback: body.playback } : {}), ...(typeof body.playlists === 'boolean' ? { playlists: body.playlists } : {}) });
      if (!b && method === 'GET') return send(res, 200, view());
      if (!b && method === 'DELETE') {
        sp.disconnect();
        return send(res, 200, view());
      }
      if (b === 'client' && method === 'PUT') {
        const body = await readJson(req);
        try {
          sp.setClient(String(body.clientId ?? ''), flags(body));
        } catch (err) {
          throw as400(err);
        }
        return send(res, 200, view());
      }
      if (b === 'options' && method === 'PUT') {
        const body = await readJson(req);
        try {
          sp.setOptions(flags(body));
        } catch (err) {
          throw as400(err);
        }
        return send(res, 200, view());
      }
      if (b === 'client' && method === 'DELETE') {
        sp.forgetClient();
        return send(res, 200, view());
      }
      if (b === 'connect' && method === 'POST') {
        try {
          return send(res, 200, { url: sp.authUrl(redirect) });
        } catch (err) {
          throw as400(err);
        }
      }
    }
    // "Report this reply" (Phase 19).
    if (a === 'reports' && app.reports) {
      if (!b && method === 'GET') {
        // Demo visitors only see their own reports.
        const reports = opts.demo ? app.reports.list().filter((r) => r.conversationId !== null && demoOwner.get(r.conversationId) === visitorKey(req)) : app.reports.list();
        return send(res, 200, { reports, inbox: opts.reportInbox && !opts.demo ? app.reports.inbox() : null, reasons: REASON_LABELS });
      }
      if (!b && method === 'POST') {
        const body = await readJson(req);
        if (!validReason(body.reason)) throw new HttpError(400, 'Choose a reason.');
        const convId = String(body.conversationId ?? '');
        const cx = ctxOf(convId);
        if (opts.demo && demoOwner.get(convId) !== visitorKey(req)) throw new HttpError(404, 'Conversation not found');
        const msg = cx.store.messages(convId).find((m) => m.id === Number(body.messageId));
        if (!msg || msg.role !== 'assistant') throw new HttpError(404, 'That reply is gone.');
        const report = app.reports.add({ messageId: msg.id, conversationId: convId, text: app.redactor.redact(msg.content), reason: body.reason, note: typeof body.note === 'string' ? body.note : '', ...(typeof msg.meta?.model === 'string' ? { model: msg.meta.model } : {}) });
        if (cx === app) cx.store.updateMessageMeta(msg.id, { reported: body.reason });
        const to = opts.reportTo ?? DEFAULT_REPORT_INBOX;
        let sent = false;
        if (body.toDeveloper !== false && to !== 'off') sent = await app.reports.send(report.id, { platform: fromPhoneApp(req) ? (/iPhone|iPad/.test(String(req.headers['user-agent'])) ? 'ios' : 'android') : 'web', appVersion: opts.info?.version ?? 'dev' }, to);
        return send(res, 201, { ok: true, sent });
      }
    }
    // Phase 29: Home Assistant (address in settings, token in the vault).
    // Phase 72: smart-home presence (per companion): what she reacts to and how, the entity pickers, a test.
    if (a === 'home' && (b === 'presence' || b === 'entities')) {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      const base = app.settings.get().home?.url;
      const token = app.vault.get(HOME_VAULT);
      if (b === 'entities' && !c && method === 'GET') {
        if (!base || !token) throw new HttpError(400, 'Connect Home Assistant first.');
        const want = String(new URL(req.url ?? '/', 'http://x').searchParams.get('domains') ?? '').split(',').map((x) => x.trim()).filter((x) => /^[a-z_]{1,40}$/.test(x)).slice(0, 8);
        const r = await netFetch(`${base}/api/states`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), redirect: 'error' }).catch((err: Error) => err);
        if (r instanceof Error || !r.ok) throw new HttpError(502, 'Couldn’t read the list from Home Assistant.');
        const all = (await r.json().catch(() => [])) as { entity_id?: string; state?: string; attributes?: { friendly_name?: unknown } }[];
        const list = (Array.isArray(all) ? all : []).filter((x) => typeof x.entity_id === 'string' && (!want.length || want.includes(x.entity_id.split('.')[0])));
        // 2.7.1: canSwitch = Today's Home tile may switch it itself (src/home-switch.ts); else Ask Sara.
        const switchable = (x: (typeof list)[number]) => {
          const plan = switchPlan(x as HaState);
          return plan.ok || plan.why === 'unreachable';
        };
        return send(res, 200, { entities: list.slice(0, 500).map((x) => ({ id: x.entity_id, name: typeof x.attributes?.friendly_name === 'string' ? x.attributes.friendly_name.slice(0, 80) : x.entity_id, state: String(x.state ?? '').slice(0, 40), canSwitch: switchable(x) })) });
      }
      // 2.7.1: Today's Home tile switches a light, switch, fan or blind itself (the owner pressing it;
      // no approval card). Locks, alarms, garage doors and the like are refused: those keep Ask Sara
      // (src/home-switch.ts). Members never get here (no 'home' in MEMBER_ROUTES); the demo is refused above.
      if (b === 'entities' && c && parts[3] === 'toggle' && !parts[4] && method === 'POST') {
        const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
        const id = safeDecode(c);
        if (!ENTITY_ID.test(id)) throw new HttpError(400, 'An entity id looks like light.kitchen.');
        if (!base || !token) throw new HttpError(400, 'Connect Home Assistant first.');
        const before = await haCall<HaState>(base, token, `/api/states/${id}`);
        if (before.status === 404) throw new HttpError(404, 'Home Assistant has no such device.');
        if (!before.data) throw new HttpError(502, 'Couldn’t reach Home Assistant.');
        const want = body.to === 'on' || body.to === 'off' ? body.to : undefined;
        // Phase 111 (TD1, §4.10): a scene the owner picked for Today runs like a switch (him pressing it);
        // a scene that isn't picked, or is named like a lock or door, goes through her (Ask Sara).
        if (id.startsWith('scene.')) {
          const nm = typeof before.data.attributes?.friendly_name === 'string' ? before.data.attributes.friendly_name : id;
          if (!sceneAllowed(id, nm, getLayout(app).prefs.home.scenes)) throw new HttpError(403, 'Ask Sara for this one: it only changes after you say yes.', { askSara: true });
          const ran = await haCall(base, token, '/api/services/scene/turn_on', { method: 'POST', body: { entity_id: id } });
          if (!ran.status || ran.status >= 400) throw new HttpError(502, 'Home Assistant didn’t make the change.');
          todayChanged(app, 'home');
          return send(res, 200, { id, name: nm.slice(0, 80), state: 'scening', was: String(before.data.state ?? '').slice(0, 40), asked: 'on' });
        }
        const plan = switchPlan(before.data, want);
        if (!plan.ok) throw plan.why === 'unreachable' ? new HttpError(409, 'Home Assistant can’t reach it right now.') : new HttpError(403, 'Ask Sara for this one: it only changes after you say yes.', { askSara: true });
        const done = await haCall(base, token, `/api/services/${plan.domain}/${plan.service}`, { method: 'POST', body: { entity_id: id } });
        if (!done.status || done.status >= 400) throw new HttpError(502, 'Home Assistant didn’t make the change.');
        // Read it back, so the tile shows what really happened.
        const after = await haCall<HaState>(base, token, `/api/states/${id}`);
        const now = after.data ?? before.data;
        const name = typeof now.attributes?.friendly_name === 'string' ? now.attributes.friendly_name.slice(0, 80) : id;
        todayChanged(app, 'home');
        return send(res, 200, { id, name, state: String(now.state ?? '').slice(0, 40), was: String(before.data.state ?? '').slice(0, 40), asked: plan.to });
      }
      const view = () => ({ ...presenceSettings(app), ...morningTodayView(app), connected: Boolean(base && token), log: app.presence?.log ?? [] });
      if (b === 'presence' && !c && method === 'GET') return send(res, 200, view());
      if (b === 'presence' && !c && method === 'PUT') {
        const body = await readJson(req);
        try {
          app.settings.update({ presence: cleanPresence(body, presenceSettings(app)) });
        } catch (err) {
          throw as400(err);
        }
        return send(res, 200, view());
      }
      if (b === 'presence' && c === 'test' && method === 'POST') {
        const body = await readJson(req);
        const kind = PRESENCE_KINDS.find((k) => k === body.kind) ?? 'arrive';
        if (!base || !token) throw new HttpError(400, 'Connect Home Assistant first.');
        if (!app.presence) throw new HttpError(400, 'Presence isn’t available here.');
        return send(res, 200, await app.presence.fire(kind, presenceSettings(app), true));
      }
      throw new HttpError(404, 'Not found');
    }
    // V2.3 (docs/design/V2HOME.md): find it on the network, test an address + token without saving, scenes by voice.
    if (a === 'home' && (b === 'discover' || b === 'test' || b === 'voice') && !c) {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      if (b === 'discover' && method === 'GET') return send(res, 200, { found: (await discoverHome()).slice(0, 8) });
      if (b === 'test' && method === 'POST') {
        const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
        let url: string;
        try {
          url = cleanHomeUrl(String(body.url ?? app.settings.get().home?.url ?? ''));
        } catch (err) {
          throw as400(err);
        }
        const typed = String(body.token ?? '').trim();
        const token = typed || (url === app.settings.get().home?.url ? app.vault.get(HOME_VAULT) : undefined);
        if (!token) throw new HttpError(400, 'Paste a long-lived access token too.');
        return send(res, 200, await testHome(url, token));
      }
      const base = app.settings.get().home?.url;
      const token = app.vault.get(HOME_VAULT);
      if (!base || !token) throw new HttpError(400, 'Connect Home Assistant first.');
      const st = await haCall<HaState[]>(base, token, '/api/states');
      if (!Array.isArray(st.data)) throw new HttpError(502, 'Couldn’t read the list from Home Assistant.');
      if (method === 'GET') return send(res, 200, { items: voiceItems(st.data, voiceList(app)) });
      if (method === 'PUT') {
        const body = await readJson(req);
        const voice = cleanVoice(body.items, st.data);
        if (typeof voice === 'string') throw new HttpError(400, voice);
        app.settings.update({ home: { url: base, ...(voice.length ? { voice } : {}) } });
        return send(res, 200, { items: voiceItems(st.data, voice) });
      }
    }
    if (a === 'home' && !b) {
      if (method === 'GET') {
        const base = app.settings.get().home?.url;
        const token = app.vault.get(HOME_VAULT);
        if (!base || !token) return send(res, 200, { url: base ?? '', hasToken: Boolean(token), ok: false });
        const r = await netFetch(`${base}/api/config`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8_000), redirect: 'error' }).catch((err: Error) => err);
        if (r instanceof Error) return send(res, 200, { url: base, hasToken: true, ok: false, error: trOwner(en("Couldn't reach it from this server ({error})."), app.settings.get(), { error: r.message }) });
        if (r.status === 401) return send(res, 200, { url: base, hasToken: true, ok: false, error: trOwner(en('Home Assistant refused the token.'), app.settings.get()) });
        const cfg = r.ok ? ((await r.json().catch(() => ({}))) as { location_name?: string; version?: string }) : {};
        return send(res, 200, { url: base, hasToken: true, ok: r.ok, name: cfg.location_name ?? null, version: cfg.version ?? null, ...(r.ok ? {} : { error: trOwner(en('Home Assistant said {status}.'), app.settings.get(), { status: r.status }) }) });
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        if (body.url === '' || body.remove === true) {
          app.settings.update({ home: undefined });
          app.vault.delete(HOME_VAULT);
          return send(res, 200, { url: '', hasToken: false });
        }
        let url: string;
        try {
          url = cleanHomeUrl(String(body.url ?? ''));
        } catch (err) {
          throw as400(err);
        }
        const token = String(body.token ?? '').trim();
        if (token && !/^[\w.-]{20,1000}$/.test(token)) throw new HttpError(400, 'That does not look like a Home Assistant access token.');
        if (!token && !app.vault.get(HOME_VAULT)) throw new HttpError(400, 'Paste a long-lived access token too.');
        const voice = app.settings.get().home?.voice;
        app.settings.update({ home: { url, ...(voice?.length ? { voice } : {}) } });
        if (token) app.vault.set(HOME_VAULT, token);
        return send(res, 200, { url, hasToken: true });
      }
    }
    // Phase 57: Settings → Connections → Apps and services → Other apps: the switches, the allowed browser addresses and the keys.
    // The stdio bridge for MCP apps that start a program (Claude Desktop): one standalone file.
    // Phase 72: Settings → Other apps → Alexa: the skill id (owner), one-time link codes, linked Alexas.
    if (a === 'alexa') {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      const myCompanion = app.companionId ?? 'main';
      const ownerOnly = () => {
        if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
      };
      const view = () => {
        const cfg = app.settings.get().alexa ?? {};
        return {
          configured: Boolean(cfg.skillId),
          ...(opts.member ? {} : { skillId: cfg.skillId ?? '', quick: cfg.quick === true }),
          owner: !opts.member,
          privateLocal: privateLocalOn(),
          codeExpiresAt: alexa.links.pendingCode(spaceId, myCompanion) ?? null,
          links: alexa.links.list(spaceId).map((l) => ({ id: l.id, companion: opts.companions?.get(l.companion)?.app.persona.name ?? app.persona.name, mine: l.companion === myCompanion, linkedAt: l.linkedAt, lastUsedAt: l.lastUsedAt ?? null })),
        };
      };
      if (!b && method === 'GET') return send(res, 200, view());
      if (!b && method === 'PUT') {
        ownerOnly();
        const body = await readJson(req);
        const cur = app.settings.get().alexa ?? {};
        let skillId = cur.skillId;
        if (body.skillId !== undefined) {
          const v = String(body.skillId ?? '').trim();
          if (v && !/^amzn1\.ask\.skill\.[0-9a-f-]{36}$/i.test(v)) throw new HttpError(400, 'A skill id looks like amzn1.ask.skill.1234abcd-…: copy it from the Alexa developer console (Your skills → View Skill ID).');
          skillId = v || undefined;
        }
        app.settings.update({ alexa: { ...(skillId ? { skillId } : {}), quick: typeof body.quick === 'boolean' ? body.quick : cur.quick === true } });
        return send(res, 200, view());
      }
      if (b === 'code' && !c && method === 'POST') {
        await readJson(req);
        if (privateLocalOn()) throw new HttpError(403, 'Private local mode is on: Alexa needs Amazon, so it is paused.');
        if (!(app.settings.get().alexa ?? {}).skillId) throw new HttpError(400, 'Set up the Alexa skill first: the owner adds its skill id here.');
        try {
          return send(res, 200, alexa.links.makeCode(spaceId, myCompanion));
        } catch (err) {
          throw as400(err);
        }
      }
      if (b === 'links' && c && !parts[3] && method === 'DELETE') {
        if (!alexa.links.unlink(spaceId, c)) throw new HttpError(404, 'That Alexa is not linked.');
        return send(res, 200, view());
      }
      if (b === 'model' && !c && method === 'GET') {
        const name = String(new URL(req.url ?? '/', 'http://x').searchParams.get('invocation') ?? '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 50);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="sara-alexa-model.json"', 'cache-control': 'no-store', ...SECURITY_HEADERS });
        return void res.end(JSON.stringify(alexaModel(name.split(' ').length >= 2 ? name : undefined), null, 2));
      }
      throw new HttpError(404, 'Not found');
    }
    if (a === 'other-apps' && b === 'bridge' && method === 'GET') {
      const f = join(webRoot, '..', 'src', 'mcp-bridge.ts');
      if (!existsSync(f)) throw new HttpError(404, 'The bridge file is not in this install.');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="sara-mcp.ts"', 'cache-control': 'no-store', ...SECURITY_HEADERS });
      return void createReadStream(f).pipe(res);
    }
    if (a === 'other-apps' && !b) {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      const view = () => ({ ...otherAppsSettings(app.settings.get()), keys: auth.devices().filter((d) => d.kind === 'api').map(({ id, label, createdAt, lastSeen }) => ({ id, label, createdAt, lastSeen, scopes: auth.apiKeyScopes(id) ?? null })) });
      if (method === 'GET') return send(res, 200, view());
      if (method === 'PUT') {
        const body = await readJson(req);
        const cur = app.settings.get().otherApps ?? {};
        let origins = cur.origins ?? [];
        if (body.origins !== undefined) {
          try {
            origins = cleanOrigins(body.origins);
          } catch (err) {
            throw as400(err);
          }
        }
        app.settings.update({ otherApps: { tools: typeof body.tools === 'boolean' ? body.tools : cur.tools === true, changes: typeof body.changes === 'boolean' ? body.changes : cur.changes === true, origins } });
        return send(res, 200, view());
      }
    }
    return NEXT;
  };
}

/** Hardening M4: Home Assistant's own routes (see the doc comment inside). */
export function createHomeAssistantApi(ctx: RouteCtx): (req: IncomingMessage, res: ServerResponse, method: string, parts: string[], deviceId: string) => Promise<void> {
  const { active, app, auth, me, opts, prunePush, requireDisclosure, runBackground, streamChat } = ctx;
  /**
   * Hardening M4: what the Home Assistant integration's token may do (it asked for this scope when it
   * signed in). Only: who she is, accept the AI notice, list companions, and talk in the conversations
   * this token made itself (channel 'home-assistant', key `<device id>:…`): list them, make one, rename
   * one, read it, send a message, decline her approvals there. Nothing else: no other conversation, no
   * memories, files, settings or devices. Her turns run without her tools unless the owner lets other
   * apps use them (Settings → Connections → Apps and services → Other apps), and with the external-app memory rule (M3).
   */
  async function homeAssistantApi(req: IncomingMessage, res: ServerResponse, method: string, parts: string[], deviceId: string): Promise<void> {
    const [a, b, c] = parts;
    const prefix = `${deviceId}:`;
    const own = (id: string) => {
      const conv = app.store.getConversation(id);
      return conv && conv.channel === HA_CHANNEL && String(conv.channelKey ?? '').startsWith(prefix) ? conv : undefined;
    };
    const mine = () => app.store.listConversations().filter((x) => x.channel === HA_CHANNEL && String(x.channelKey ?? '').startsWith(prefix));
    const turnOpts = (): TurnOptions => ({ noTools: !otherAppsSettings(app.settings.get()).tools, externalApp: true });
    if (a === 'device' && b === 'whoami' && method === 'GET') {
      const d = auth.devices().find((x) => x.id === deviceId);
      return send(res, 200, { companion: app.persona.name, device: d ? { id: d.id, label: d.label, scope: 'home-assistant' } : null, disclosureAccepted: Boolean(app.settings.get().disclosureAcceptedAt), disclosure: disclosureText(app.persona.name, appLanguage(app.settings.get())) });
    }
    if (a === 'device' && b === 'logout' && method === 'POST') {
      auth.signOut(deviceId);
      prunePush();
      return send(res, 200, { ok: true });
    }
    if (a === 'disclosure' && b === 'accept' && method === 'POST') {
      app.settings.update({ disclosureAcceptedAt: app.now().toISOString() });
      return send(res, 200, { ok: true });
    }
    if (a === 'companions' && !b && method === 'GET' && opts.companions) {
      // Names only (no pictures or settings).
      return send(res, 200, { companions: opts.companions.view(app.companionId ?? 'main').map((x) => ({ id: x.id, name: x.name, main: x.main })) });
    }
    if (a === 'conversations' && !b && method === 'GET') return send(res, 200, mine().map((x) => ({ ...x, working: active.has(x.id) })));
    if (a === 'conversations' && !b && method === 'POST') {
      await readJson(req);
      if (mine().length >= 500) throw new HttpError(429, 'Home Assistant has made 500 conversations: delete some in {brand} first.');
      return send(res, 201, app.store.createConversation({ title: 'Home Assistant', channel: HA_CHANNEL, channelKey: `${prefix}${randomBytes(6).toString('base64url')}` }));
    }
    if (a === 'conversations' && b) {
      const conv = own(b);
      if (!conv) throw new HttpError(404, 'Conversation not found');
      if (!c && method === 'PATCH') {
        const body = await readJson(req);
        return send(res, 200, app.store.updateConversation(b, body.title !== undefined ? { title: String(body.title).slice(0, 120) } : {}));
      }
      if (c === 'messages' && !parts[3] && method === 'GET') {
        const sp = new URL(req.url ?? '/', 'http://x').searchParams;
        const page = app.store.messagesPage(b, { limit: Math.min(200, Math.max(1, Number(sp.get('limit')) || 50)) });
        return send(res, 200, { messages: page.messages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt })), earlier: page.earlier });
      }
      if (c === 'messages' && !parts[3] && method === 'POST') {
        requireDisclosure(req);
        const body = await readJson(req);
        const content = String(body.content ?? '').trim();
        if (!content) throw new HttpError(400, 'Message is empty');
        if (content.length > 100_000) throw new HttpError(413, 'Message too long');
        if (body.background === true) {
          if (active.has(b)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
          void runBackground(b, content, turnOpts());
          return send(res, 202, { ok: true });
        }
        return streamChat(req, res, b, content, turnOpts());
      }
    }
    // Declining what she asked for in its own conversations (approving is for the owner, in Sara).
    if (a === 'approvals' && b && method === 'POST') {
      const body = await readJson(req);
      if (body.approved !== false) throw new HttpError(403, 'Approve her actions in {brand} itself.');
      if (!mine().some((x) => app.approvals.pendingFor(x.id).includes(b)) || !app.approvals.decide(b, false)) throw new HttpError(404, 'That request is no longer waiting.');
      return send(res, 200, { ok: true });
    }
    throw new HttpError(403, 'Home Assistant can only talk with her in its own conversations.');
  }
  return homeAssistantApi;
}
