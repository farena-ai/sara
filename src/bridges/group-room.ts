// C24: group chats on Telegram and Discord. A Telegram group or a Discord channel where her bot is
// can be linked to one of the app's group chats (src/group.ts): a message there that calls on the
// room (her bot named or replied to, a member named, @all) gets a normal group round
// (src/group-round.ts) and each companion's reply is posted by the one bot with her name in front
// ("Mia: …"; on Telegram one bot carries the room). T78: on Discord each companion speaks with her own
// name (and, when it is public, her picture) through one webhook per linked channel, when her bot
// may make one; the name prefix is the fallback.
// T87: every companion has her own bots; a linked chat is carried by the bot of the companion that
// linked it (`GroupLink.via`), and the other companions' bots stay quiet there.
//
// T78 also: documents and voice notes in rooms. The owner's documents go to each member's own
// library (her own copy, as photos do) and count as outside words in every copy (src/taint.ts);
// someone else's are refused as in a one-to-one chat. Voice notes are heard by the bridge (the
// same transcription as one-to-one voice notes) and become an ordinary line of whoever sent it.
//
// What stays as it is:
// - each companion is her own identity with her own copy of the room (her own memory of it);
// - the owner's lines are his; anyone else's line is stored as theirs (`meta.guest`), checked as
//   someone else's words, answered with no tools, never adult, and never a fact about the owner;
// - the minors block, crisis help and AI notices of the round; only an adult group or
//   age-restricted channel can be adult, and only on the owner's own line;
// - a tool that needs the owner's OK can only come from his own line, and its card goes to his
//   private chat with the bot (never to the room);
// - "Answer other people" off: only the owner's lines get a round.
import type { AppContext } from '../chat.ts';
import { GROUP_CHANNEL, groupRooms, namesIn, type GroupGuest, type GroupRoom, type GroupRooms, type Speaker } from '../group.ts';
import { personChanged } from '../group-members.ts';
import { runGroupRound, type RoundMember } from '../group-round.ts';
import { en } from '../i18n.ts';
import { appFaceOf } from '../app-face.ts';
import { accessInfo } from '../platform.ts';
import { takeChatDocument, type SharedDoc } from '../library/intake.ts';
import { othersPhotosOn, PHOTOS_OFF_LINE, takeIncoming, type IncomingFile } from './media.ts';
import { takeSharedFiles, withShared, type ChatFile } from './chat-files.ts';
import { MINOR_BLOCK_REPLY } from '../safety.ts';
import { rooms as roomsDb } from './rooms.ts';

export type RoomBridge = 'telegram' | 'discord';
export const BUSY_LINE = en('One moment: the group is still answering.');
export const SMALL_LINE = en('This group chat needs at least two of its companions.');
/** T78: someone else's document in a linked chat (as in a one-to-one chat: only the owner's are kept). */
export const DOCS_OWNER_ONLY_LINE = en('I only keep documents for the person who runs me.');
/** T78: room settings, a Telegram group (her bot's privacy mode is on, or not known yet). */
export const TG_PRIVACY_NOTE = en('Naming a companion ("Mia, …" or "@Mia") only reaches the group chat when her bot\'s privacy mode is off; naming the bot itself or replying to it always works. To turn it off: in Telegram open @BotFather, send /setprivacy, pick her bot, choose Disable, then remove the bot from the group and add it back.');

/** The rooms of this server (shared by every companion). */
export const serverRooms = (app: AppContext): GroupRooms => groupRooms(app.rootDir ?? app.dataDir);

/** A bridge chat she has been in, for the app's "Link a group" list. */
export interface LinkPlace {
  bridge: RoomBridge;
  key: string;
  title: string;
  adult: boolean;
  /** The group chat it is linked to now, if any. */
  linkedTo: string | null;
  /** T87: the companion whose bot has been there (and carries the chat once it is linked). */
  via: string;
}

const viaOf = (app: Pick<AppContext, 'companionId'>): string => app.companionId ?? 'main';

/** The Telegram groups and Discord channels a companion's own bot has seen (the B3 rooms table). */
export function linkablePlaces(main: AppContext, rs: GroupRooms = serverRooms(main)): LinkPlace[] {
  const rows = roomsDb(main).prepare("SELECT bridge, key, title, parent_title, adult FROM rooms WHERE kind = 'room' AND bridge IN ('telegram', 'discord') ORDER BY updated_at DESC LIMIT 200").all() as { bridge: RoomBridge; key: string; title: string; parent_title: string | null; adult: number }[];
  return rows.map((r) => ({ bridge: r.bridge, key: r.key, title: r.bridge === 'discord' ? `#${r.title}${r.parent_title ? ` · ${r.parent_title}` : ''}` : r.title, adult: Number(r.adult) === 1, linkedTo: rs.byLink(r.bridge, r.key)?.id ?? null, via: viaOf(main) }));
}

/**
 * T87: the places every companion's bot has seen (the first companion first; a chat two bots share
 * is listed once, for the first of them). Each is linked through that companion's own bot.
 */
export function linkablePlacesAll(apps: AppContext[], rs: GroupRooms): LinkPlace[] {
  const seen = new Set<string>();
  const out: LinkPlace[] = [];
  for (const a of apps) {
    let list: LinkPlace[] = [];
    try {
      list = linkablePlaces(a, rs);
    } catch {
      continue;
    }
    for (const p of list) {
      const k = `${p.bridge}|${p.key}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}

/** The link of a bridge chat, in whichever room has it. */
function linkOf(app: AppContext, bridge: RoomBridge, key: string): { room: GroupRoom; via: string } | undefined {
  if (app.member || app.demo) return undefined;
  try {
    const room = serverRooms(app).byLink(bridge, key);
    const l = room?.links?.find((x) => x.bridge === bridge && x.key === key);
    return room && l ? { room, via: l.via ?? 'main' } : undefined;
  } catch {
    return undefined;
  }
}

/** The group chat a bridge chat is linked to, when it is linked through this companion's own bot. */
export function linkedRoom(app: AppContext, bridge: RoomBridge, key: string): GroupRoom | undefined {
  const l = linkOf(app, bridge, key);
  return l && l.via === viaOf(app) ? l.room : undefined;
}

/** T87: the chat is linked to a group chat through another companion's bot (her own bot stays out of it). */
export function linkedElsewhere(app: AppContext, bridge: RoomBridge, key: string): boolean {
  const l = linkOf(app, bridge, key);
  return Boolean(l && l.via !== viaOf(app));
}

/** T87: the app of the companion whose bot carries a link (the main companion's for old links). */
export function linkApp(main: AppContext, link: { via?: string }): AppContext | undefined {
  const id = link.via ?? 'main';
  return main.companions?.get(id)?.app ?? (id === viaOf(main) ? main : undefined);
}

/** Each member's app by id (the main companion's own app included). */
function appOf(main: AppContext): (id: string) => AppContext | undefined {
  return (id) => main.companions?.get(id)?.app ?? (id === (main.companionId ?? 'main') ? main : undefined);
}

/** The members of a room, each with her own copy (one is made when it is missing). */
export function roomMembers(main: AppContext, room: GroupRoom): RoundMember[] {
  const of = appOf(main);
  return room.members.flatMap((id, i): RoundMember[] => {
    const a = of(id);
    if (!a) return [];
    const copy = a.store.findChannelConversation(GROUP_CHANNEL, room.id) ?? a.store.createConversation({ title: room.title, channel: GROUP_CHANNEL, channelKey: room.id, private: room.private });
    return [{ id, app: a, convId: copy.id, speaker: { id, name: a.persona.name, color: i } }];
  });
}

/** Whether a line in a linked chat is for the room: a member named (or @named), or @all / @everyone. The bridge adds its own checks (her bot named or replied to). */
export function roomCalled(main: AppContext, room: GroupRoom, text: string): boolean {
  if (/(^|[^\p{L}\p{N}])@(all|everyone|everybody)(?![\p{L}\p{N}])/iu.test(text)) return true;
  const of = appOf(main);
  const members = room.members.flatMap((id) => {
    const a = of(id);
    return a ? [{ id, name: a.persona.name }] : [];
  });
  return namesIn(text, members).length > 0;
}

/**
 * T78: her picture for a Discord webhook, only where the app already shows it to anyone: the
 * built-in look at the server's public https address (the sign-in page's art). A custom look or an
 * uploaded picture is only for the signed-in owner, so those companions get none.
 */
export function publicAvatar(app: AppContext): string | undefined {
  try {
    if (appFaceOf(app).kind !== 'builtin') return undefined;
    const a = accessInfo();
    if (a.mode !== 'domain' || !a.url?.startsWith('https:')) return undefined;
    return `${new URL(a.url).origin}/app-icon.png?s=256`;
  } catch {
    return undefined;
  }
}

/** T78: what the room settings say about a linked chat (English; the app shows them in its language). */
export function linkNotes(main: AppContext, link: { bridge: string; key: string; via?: string }): string[] {
  // T87: the notes of the bot that carries it (the companion that linked it).
  const b = linkApp(main, link)?.bridges;
  if (link.bridge === 'telegram') return b?.telegram?.privacyOff() === true ? [] : [TG_PRIVACY_NOTE];
  if (link.bridge === 'discord') return b?.discord?.roomNotes(link.key) ?? [];
  return [];
}

/** How a companion's reply is posted by the one bot: her name in front. */
export function speakerLine(bridge: RoomBridge, name: string, text: string): string {
  const who = name.replace(/[*_`~|[\]]/g, '').trim() || '?';
  return bridge === 'discord' ? `**${who}:** ${text}` : `${who}: ${text}`;
}

/** What the bridge does with the round's output. */
export interface RoomOut {
  /**
   * Posts one line in the linked chat (a companion's reply with her name in front, or the app's own
   * line). For a companion's reply `as` carries the bare reply and her public picture (T78: a
   * Discord webhook posts it under her own name; the prefixed line is the fallback). T192: `app` is hers,
   * for a voice note in her own voice.
   */
  post(text: string, speaker: Speaker | null, as?: { said: string; avatar?: string; app?: AppContext }): Promise<void>;
  /** A tool that needs the owner's OK: the bridge sends the Allow / Deny buttons to his private chat. */
  approval(ev: { approvalId: string; summary: string; speaker: Speaker | null }): Promise<void>;
}

export interface RoomMessage {
  bridge: RoomBridge;
  key: string;
  /** "the Telegram group \"Book club\"" / "the Discord channel #general · My Server" (for each companion's room line). */
  where: string;
  /** The place is an adult group or an age-restricted channel. */
  adult: boolean;
  /** Who wrote it (decided by the bridge from the platform id, never by a name). */
  author: { id: string; name: string; owner: boolean };
  text: string;
  /** Pictures in the message (already downloaded, size-checked by the bridge). */
  photos?: IncomingFile[];
  /** T78: documents in the message (already downloaded, size-checked by the bridge). */
  docs?: { name: string; bytes: Buffer }[];
  /** T199: pastes, videos and someone else's documents (read once for this round, never kept), src/bridges/chat-files.ts. */
  shared?: ChatFile[];
}

/**
 * T78: the owner's documents in a linked chat: each member keeps her own copy in her own library
 * (kept, or read once when the caption asks), as in a one-to-one chat. Members that share one
 * library share the document. Returns each member's documents and the lines to say.
 */
async function takeRoomDocuments(members: RoundMember[], files: { name: string; bytes: Buffer }[], caption: string, bridge: RoomBridge): Promise<{ docs: Record<string, SharedDoc[]>; problems: string[] }> {
  const docs: Record<string, SharedDoc[]> = {};
  const problems = new Set<string>();
  const byLibrary = new Map<unknown, RoundMember[]>();
  for (const m of members) byLibrary.set(m.app.library ?? m, [...(byLibrary.get(m.app.library ?? m) ?? []), m]);
  // One member at a time per shared library (a kept document is then found again, not added twice).
  await Promise.all([...byLibrary.values()].map(async (ms) => {
    for (const m of ms) {
      const conv = m.app.store.getConversation(m.convId);
      if (!conv) continue;
      for (const f of files) {
        const r: { doc?: SharedDoc; problem?: string } = await takeChatDocument(m.app, conv, f, caption, bridge).catch((err: Error) => ({ problem: err.message }));
        if (r.doc) (docs[m.id] ??= []).push(r.doc);
        else if (r.problem) problems.add(r.problem);
      }
    }
  }));
  return { docs, problems: [...problems] };
}

/**
 * One message in a linked chat: runs the round and posts each reply. Returns how many companions
 * answered (0 when nothing ran: busy, too few members, a refused picture).
 */
export async function answerLinkedRoom(main: AppContext, room: GroupRoom, msg: RoomMessage, out: RoomOut, signal: AbortSignal = new AbortController().signal): Promise<number> {
  const rs = serverRooms(main);
  /** The app's own line in the chat; nothing was answered. */
  const say = async (line: string): Promise<number> => {
    await out.post(line, null);
    return 0;
  };
  const members = roomMembers(main, room);
  if (members.length < 2) return say(SMALL_LINE);
  if (rs.isBusy(room.id)) return say(BUSY_LINE);
  const guest: GroupGuest | undefined = msg.author.owner ? undefined : { name: msg.author.name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'someone', platform: msg.bridge, id: msg.author.id };
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal.addEventListener('abort', stop, { once: true });
  rs.setBusy(room.id, ctl);
  try {
    let text = msg.text.trim();
    let images: Record<string, string[]> | undefined;
    // T199: a paste is the text of the message; someone else's document is read once; a video gives frames and words.
    let readOnce = '';
    if (msg.shared?.length) {
      const s = await takeSharedFiles(main, { who: guest ? 'person' : 'owner', name: guest?.name ?? 'the owner', othersPhotos: !guest || othersPhotosOn(main, msg.bridge, msg.key) }, msg.shared);
      if (s.blocked) return say(MINOR_BLOCK_REPLY);
      for (const l of s.lines) await out.post(l, null);
      text = withShared(text, s);
      readOnce = s.readOnce;
      if (s.frames.length) msg = { ...msg, photos: [...(msg.photos ?? []), ...s.frames] };
      if (!text && !msg.photos?.length && !msg.docs?.length) return 0;
    }
    if (msg.photos?.length) {
      const first = members[0];
      if (!guest) {
        // The owner's own pictures: every member keeps her own copy and sees them.
        images = Object.fromEntries(members.map((m) => [m.id, msg.photos!.flatMap((f) => (m.app.uploads ? [m.app.uploads.saveBytes(f.bytes).id] : []))]));
      } else {
        // Someone else's: only where the owner allows them, described first (never shown to the talking model).
        if (!othersPhotosOn(main, msg.bridge, msg.key)) return say(PHOTOS_OFF_LINE);
        const conv = first.app.store.getConversation(first.convId)!;
        const taken = await takeIncoming(first.app, conv, { bridge: msg.bridge, chatKey: msg.key, who: 'person', name: guest.name, place: 'room', adult: false }, msg.photos);
        if (taken.blocked) return say(taken.blocked.reply);
        for (const r of taken.refused) await out.post(r, null);
        if (!taken.described) return 0;
        text = `${text || '(photo)'}${taken.described}`;
      }
    }
    let docs: Record<string, SharedDoc[]> | undefined;
    if (msg.docs?.length) {
      if (guest) {
        await out.post(DOCS_OWNER_ONLY_LINE, null);
        if (!text && !msg.photos?.length) return 0;
      } else {
        const taken = await takeRoomDocuments(members, msg.docs, text, msg.bridge);
        for (const p of taken.problems) await out.post(p, null);
        const names = [...new Set(Object.values(taken.docs).flat().map((d) => d.name))];
        if (names.length) docs = taken.docs;
        else if (!text && !msg.photos?.length) return 0;
        if (!text && names.length) text = `📄 ${names.join(', ')}`;
      }
    }
    if (!text) text = '(photo)';
    let replies = 0;
    let speaker: Speaker | null = null;
    const viewer = members[0];
    for await (const ev of runGroupRound({ room, rooms: rs, members, viewerId: viewer.id, text, signal: ctl.signal, via: msg.bridge, where: msg.where, adultRoom: msg.adult, ...(guest ? { guest } : {}), ...(images ? { images } : {}), ...(docs ? { docs, outside: true } : {}), ...(readOnce ? { readOnce } : {}) })) {
      if (ev.type === 'speaker') speaker = ev.speaker;
      else if (ev.type === 'approval') await out.approval({ approvalId: ev.approvalId, summary: ev.summary, speaker });
      // The AI notices and crisis help show in the chat too.
      else if (ev.type === 'notice' && (ev.kind === 'crisis' || ev.kind === 'disclosure')) await out.post(`ℹ️ ${ev.text}`, null);
      else if (ev.type === 'done') {
        const said = viewer.app.store.messageById(ev.messageId)?.content.trim();
        if (said && speaker) {
          const id = speaker.id;
          const who = members.find((m) => m.id === id);
          const avatar = msg.bridge === 'discord' && who ? publicAvatar(who.app) : undefined;
          await out.post(speakerLine(msg.bridge, speaker.name, said), speaker, { said, ...(avatar ? { avatar } : {}), ...(who ? { app: who.app } : {}) });
        } else if (said) await out.post(said, null);
      } else if (ev.type === 'group_done') replies = ev.replies;
    }
    return replies;
  } finally {
    rs.setBusy(room.id, null);
    signal.removeEventListener('abort', stop);
  }
}

/** C24: someone joined or left a linked chat: a line in every member's copy. */
export function linkedPersonChanged(main: AppContext, bridge: RoomBridge, key: string, name: string, joined: boolean): boolean {
  const room = linkedRoom(main, bridge, key);
  if (!room) return false;
  personChanged(room, appOf(main), { name, app: bridge === 'telegram' ? 'Telegram' : 'Discord', joined });
  return true;
}

/** C24: her bot was removed from a linked chat: the link goes (the group chat stays in the app). */
export function linkedChatGone(main: AppContext, bridge: RoomBridge, key: string): boolean {
  if (!linkedRoom(main, bridge, key)) return false;
  return serverRooms(main).unlink(bridge, key);
}
