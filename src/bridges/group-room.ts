// C24: group chats on Telegram and Discord. A Telegram group or a Discord channel where her bot is
// can be linked to one of the app's group chats (src/group.ts): a message there that calls on the
// room (her bot named or replied to, a member named, @all) gets a normal group round
// (src/group-round.ts) and each companion's reply is posted by the one bot with her name in front
// ("Mia: …"; Telegram has one bot per server and the Discord bridge has no webhooks, so a name
// prefix is how each speaks as herself).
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
import { othersPhotosOn, PHOTOS_OFF_LINE, takeIncoming, type IncomingFile } from './media.ts';
import { rooms as roomsDb } from './rooms.ts';

export type RoomBridge = 'telegram' | 'discord';
export const BUSY_LINE = en('One moment: the group is still answering.');
export const SMALL_LINE = en('This group chat needs at least two of its companions.');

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
}

/** The Telegram groups and Discord channels the main companion's bot has seen (the B3 rooms table). */
export function linkablePlaces(main: AppContext, rs: GroupRooms = serverRooms(main)): LinkPlace[] {
  const rows = roomsDb(main).prepare("SELECT bridge, key, title, parent_title, adult FROM rooms WHERE kind = 'room' AND bridge IN ('telegram', 'discord') ORDER BY updated_at DESC LIMIT 200").all() as { bridge: RoomBridge; key: string; title: string; parent_title: string | null; adult: number }[];
  return rows.map((r) => ({ bridge: r.bridge, key: r.key, title: r.bridge === 'discord' ? `#${r.title}${r.parent_title ? ` · ${r.parent_title}` : ''}` : r.title, adult: Number(r.adult) === 1, linkedTo: rs.byLink(r.bridge, r.key)?.id ?? null }));
}

/** The group chat a bridge chat is linked to (only the main companion's bridges carry rooms). */
export function linkedRoom(app: AppContext, bridge: RoomBridge, key: string): GroupRoom | undefined {
  if (app.member || app.demo) return undefined;
  try {
    return serverRooms(app).byLink(bridge, key);
  } catch {
    return undefined;
  }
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

/** How a companion's reply is posted by the one bot: her name in front. */
export function speakerLine(bridge: RoomBridge, name: string, text: string): string {
  const who = name.replace(/[*_`~|[\]]/g, '').trim() || '?';
  return bridge === 'discord' ? `**${who}:** ${text}` : `${who}: ${text}`;
}

/** What the bridge does with the round's output. */
export interface RoomOut {
  /** Posts one line in the linked chat (a companion's reply with her name in front, or the app's own line). */
  post(text: string, speaker: Speaker | null): Promise<void>;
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
    if (!text) text = '(photo)';
    let replies = 0;
    let speaker: Speaker | null = null;
    const viewer = members[0];
    for await (const ev of runGroupRound({ room, rooms: rs, members, viewerId: viewer.id, text, signal: ctl.signal, via: msg.bridge, where: msg.where, adultRoom: msg.adult, ...(guest ? { guest } : {}), ...(images ? { images } : {}) })) {
      if (ev.type === 'speaker') speaker = ev.speaker;
      else if (ev.type === 'approval') await out.approval({ approvalId: ev.approvalId, summary: ev.summary, speaker });
      // The AI notices and crisis help show in the chat too.
      else if (ev.type === 'notice' && (ev.kind === 'crisis' || ev.kind === 'disclosure')) await out.post(`ℹ️ ${ev.text}`, null);
      else if (ev.type === 'done') {
        const said = viewer.app.store.messageById(ev.messageId)?.content.trim();
        if (said) await out.post(speaker ? speakerLine(msg.bridge, speaker.name, said) : said, speaker);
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
