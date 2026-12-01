// C25 (T191): the routes and the streamed round of household group chats (src/household-rooms.ts),
// kept out of src/server.ts: /api/groups/household (people to pick, start one), PATCH /api/groups/<id>
// and POST /api/groups/<id>/leave for a household room, and a message sent from any person's copy.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppContext } from './chat.ts';
import { runGroupRound, type RoundMember } from './group-round.ts';
import type { MemberRecord } from './household.ts';
import { changeHouseholdRoom, createHouseholdRoom, HouseholdRoomError, householdPeople, householdRoomView, householdRooms, householdRound, leaveHouseholdRoom, MIN_PEOPLE, seatId, type HouseholdRoom } from './household-rooms.ts';
import { HttpError, readJson, SECURITY_HEADERS, send } from './http.ts';
import { isGroupChannel } from './group.ts';
import type { Conversation } from './store.ts';

const asHttp = (err: unknown): never => {
  if (err instanceof HouseholdRoomError) throw new HttpError(err.status, err.message);
  throw err;
};

/** The household room a conversation is a copy of, seen from this space (undefined: not one, or not theirs). */
export function householdRoomOf(conv: Pick<Conversation, 'channel' | 'channelKey'>, space: string): { room: HouseholdRoom; view: ReturnType<typeof householdRoomView>; stop: () => boolean; busy: () => boolean } | undefined {
  if (!isGroupChannel(conv.channel)) return undefined;
  const h = householdRooms();
  const room = h?.store.get(conv.channelKey);
  if (!h || !room) return undefined;
  // A person who left keeps their copy to read; it shows the room as it is now.
  return { room, view: householdRoomView(h.dir, room, space), stop: () => h.store.stop(room.id), busy: () => h.store.isBusy(room.id) };
}

/** /api/groups… for household rooms. True when it answered. */
export async function householdRoomRoute(o: { req: IncomingMessage; res: ServerResponse; method: string; parts: string[]; app: AppContext; spaceId: string; member?: MemberRecord }): Promise<boolean> {
  const [, b, c] = o.parts;
  const h = householdRooms();
  if (!h || !b) return false;
  const isHouse = b === 'household';
  const room = isHouse ? undefined : h.store.get(b);
  if (!isHouse && !room) return false;
  // W2.3: a hosted friend is not part of the household.
  if (o.member?.hosted) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
  const me = o.spaceId;
  try {
    if (isHouse && c === 'people' && o.method === 'GET') {
      send(o.res, 200, { people: householdPeople(h.dir, me) });
      return true;
    }
    if (isHouse && !c && o.method === 'POST') {
      const made = createHouseholdRoom(h.store, h.dir, me, await readJson(o.req), o.app.now());
      const here = o.app.companionId ?? 'main';
      const mine = made.room.seats.filter((x) => x.space === me);
      const open = mine.find((x) => x.companion === here) ?? mine[0];
      // Made from a companion who isn't in it: the app switches to the first of theirs who is.
      send(o.res, 201, { room: householdRoomView(h.dir, made.room, me), conversationId: made.copies[seatId(open)], companion: open.companion === here ? null : open.companion });
      return true;
    }
    if (room && !c && o.method === 'PATCH') {
      const next = changeHouseholdRoom(h.store, h.dir, room, me, await readJson(o.req));
      send(o.res, 200, { room: householdRoomView(h.dir, next, me) });
      return true;
    }
    if (room && c === 'leave' && o.method === 'POST') {
      const next = leaveHouseholdRoom(h.store, h.dir, room, me);
      send(o.res, 200, { room: householdRoomView(h.dir, next, me) });
      return true;
    }
    if (room && c === 'links') throw new HttpError(400, 'Household group chats can’t be linked to Telegram or Discord.');
  } catch (err) {
    asHttp(err);
  }
  if (room) throw new HttpError(404, 'Not found');
  return false;
}

/** One round in a household room, streamed like a turn (each reply starts with a `speaker` event). */
export async function streamHouseholdRound(o: { res: ServerResponse; conv: Conversation; app: AppContext; spaceId: string; content: string; photos: string[]; controller: AbortController; copyPhotos: (members: RoundMember[], photos: string[]) => Record<string, string[]> }): Promise<void> {
  const h = householdRooms();
  const room = h?.store.get(o.conv.channelKey);
  if (!h || !room) throw new HttpError(404, 'This group chat is gone.');
  const here = o.app.companionId ?? 'main';
  if (!room.seats.some((x) => x.space === o.spaceId && x.companion === here)) throw new HttpError(409, 'She left this group chat. Open it from one of its members to write there.');
  const r = householdRound(h.store, h.dir, room, o.spaceId, here);
  if (r.people < MIN_PEOPLE) throw new HttpError(400, 'This group chat needs at least two people in it.');
  if (h.store.isBusy(room.id)) throw new HttpError(409, 'The group is still answering. Wait for them or press Stop.');
  const { res, controller } = o;
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive', ...SECURITY_HEADERS });
  const write = (chunk: string) => {
    if (!res.destroyed && !res.writableEnded) res.write(chunk);
  };
  const heartbeat = setInterval(() => write(': ping\n\n'), 15_000);
  h.store.setBusy(room.id, controller);
  // Every copy's own app (each person's space) hears that the room is working, then that it is done.
  const tell = (state: 'started' | 'ended') => {
    for (const m of r.members) m.app.events?.publish({ type: 'turn', conversationId: m.convId, state });
  };
  tell('started');
  try {
    const images = o.photos.length ? o.copyPhotos(r.members, o.photos) : undefined;
    for await (const ev of runGroupRound({ room: r.room, rooms: r.rooms, members: r.members, viewerId: r.viewerId, text: o.content, signal: controller.signal, household: r.household, adultRoom: false, ...(images ? { images } : {}) })) {
      write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    }
  } finally {
    clearInterval(heartbeat);
    h.store.setBusy(room.id, null);
    tell('ended');
    if (!res.writableEnded) res.end();
  }
}

