// C24: who is in a group chat can change after it starts. Adding a companion gives her a copy of
// the room in her own database from now on (she never sees what was said before she joined, so
// her memory holds only what was said in her presence, as in src/group.ts); removing one keeps her
// copy as it was (what she heard there stays hers) but she answers there no more. Every copy gets
// a line saying who joined or left. People joining or leaving a linked Telegram group or Discord
// channel get the same kind of line (src/bridges/group-room.ts).
import type { AppContext } from './chat.ts';
import { en } from './i18n.ts';
import { GROUP_CHANNEL, MAX_MEMBERS, MIN_MEMBERS, type GroupRoom, type GroupRooms } from './group.ts';

export const JOINED = en('{name} joined the group chat.');
export const LEFT = en('{name} left the group chat.');
export const PERSON_JOINED = en('{name} joined the group on {app}.');
export const PERSON_LEFT = en('{name} left the group on {app}.');

/** Fills a line's {placeholders} (the stored English text; the app shows it in its own language from `meta.key`). */
const fill = (line: string, params: Record<string, string>): string => line.replace(/\{(\w+)\}/g, (_, k: string) => params[k] ?? '');

export class MembersError extends Error {}

/** A line in a member's copy (a notice: the app shows it, her model never reads it as anyone's words). */
export function roomNotice(app: AppContext, convId: string, key: string, params: Record<string, string>): void {
  app.store.addMessage(convId, 'notice', `group:${fill(key, params)}`, { key, params });
}

/**
 * Changes who is in the room. `wanted` is the new line-up in speaking order (2 to 4 of the owner's
 * companions). Returns who was added and who was removed.
 */
export function changeMembers(rooms: GroupRooms, room: GroupRoom, wanted: string[], appOf: (id: string) => AppContext | undefined): { room: GroupRoom; added: string[]; removed: string[] } {
  const ids = [...new Set(wanted.map(String))];
  if (ids.length < MIN_MEMBERS || ids.length > MAX_MEMBERS) throw new MembersError(en('Pick 2 to 4 companions.'));
  if (ids.some((id) => !appOf(id))) throw new MembersError(en('No such companion.'));
  if (rooms.isBusy(room.id)) throw new MembersError(en('The group is still answering. Wait for them or press Stop.'));
  const added = ids.filter((id) => !room.members.includes(id));
  const removed = room.members.filter((id) => !ids.includes(id));
  for (const id of added) {
    const a = appOf(id)!;
    // She was here before: her old copy carries on (with a line that she is back).
    if (!a.store.findChannelConversation(GROUP_CHANNEL, room.id)) a.store.createConversation({ title: room.title, channel: GROUP_CHANNEL, channelKey: room.id, private: room.private });
  }
  // Her AI notice shows again when she (re)joins.
  const disclosedAt = Object.fromEntries(Object.entries(room.disclosedAt).filter(([id]) => !added.includes(id)));
  const updated = rooms.update(room.id, { members: ids, disclosedAt, next: 0 })!;
  const copies = [...new Set([...ids, ...removed])].flatMap((id) => {
    const a = appOf(id);
    const c = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
    return a && c ? [{ a, c }] : [];
  });
  for (const [list, key] of [[added, JOINED], [removed, LEFT]] as const) {
    for (const id of list) {
      const name = appOf(id)?.persona.name ?? '?';
      for (const { a, c } of copies) roomNotice(a, c.id, key, { name });
    }
  }
  return { room: updated, added, removed };
}

/** C24: a person joined or left a linked Telegram group or Discord channel: every member's copy gets a line. */
export function personChanged(room: GroupRoom, appOf: (id: string) => AppContext | undefined, change: { name: string; app: string; joined: boolean }): number {
  let n = 0;
  for (const id of room.members) {
    const a = appOf(id);
    const c = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
    if (!a || !c) continue;
    roomNotice(a, c.id, change.joined ? PERSON_JOINED : PERSON_LEFT, { name: change.name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'someone', app: change.app });
    n++;
  }
  return n;
}
