// C25 (T191): household group chats. A group chat across the people of one server (the owner and
// household members, each in their own space and account) and their companions. Hosted friends are
// not household members and never take part (src/household.ts hosted()).
//
// How a room is kept: the room's settings (who is in it, title, turn style) are household-wide, in
// <owner data>/household-rooms.json. Every companion in the room keeps her own copy of the chat in her
// own database (channel 'group', channelKey = the room id, as for one person's group chats in
// src/group.ts), so each person sees the room in their own chat list and each companion remembers
// only what was said while she was there. A line is its writer's own for their own companions; for
// every other person's companions it is someone else's line (`meta.guest`, platform 'household'):
// no tools, never adult, never a fact about their own person (src/group-round.ts guestFor). Approvals
// stay with whoever owns the companion and her tools (her own space's broker). A child in the room
// makes every turn kid-safe and tool-free for everyone, and only a parent can add a child.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { AGE_BANDS, bandOf, type ChildProfile } from './family.ts';
import { writeFileAtomic } from './fs-util.ts';
import { clampBanter, GROUP_CHANNEL, TURN_STYLES, type GroupRoom, type TurnStyle } from './group.ts';
import { JOINED, LEFT, roomNotice } from './group-members.ts';
import type { HouseholdRound, RoundMember } from './group-round.ts';
import { en } from './i18n.ts';

export const HOUSEHOLD_ROOMS_FILE = 'household-rooms.json';
/** Companions in one household room, all people together. */
export const MAX_SEATS = 6;
/** Companions one person brings. */
export const MAX_OWN = 4;
/** A household room is a group chat of at least two people. */
export const MIN_PEOPLE = 2;

/** One companion in the room: whose she is (the space: 'owner' or a member id) and which one. */
export interface Seat {
  space: string;
  companion: string;
}
export const seatId = (s: Seat): string => `${s.space}:${s.companion}`;

export interface HouseholdRoom {
  id: string;
  title: string;
  /** In speaking order; the position is also her colour. */
  seats: Seat[];
  turnStyle: TurnStyle;
  banter: number;
  createdAt: string;
  /** The space that started it. */
  createdBy: string;
  next: number;
  /** When each seat's AI notice was last shown (by seat id). */
  disclosedAt: Record<string, string>;
}

/** One person of the household, as the rooms see them (set by main.ts). */
export interface HouseholdPerson {
  space: string;
  /** What their own companions call them. */
  name: string;
  child?: ChildProfile;
  /** Their companions' ids (the first is their main one). */
  companions(): string[];
  app(companion: string): AppContext | undefined;
}
export interface HouseholdDirectory {
  /** The owner and every active household member (never hosted friends, paused or leaving members). */
  people(): HouseholdPerson[];
  /** A parent in Family (the owner always is). */
  isParent(space: string): boolean;
}

export class HouseholdRoomError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const cleanTitle = (v: unknown, d: string): string => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || d;

/** The household rooms, in the owner's data folder (small; written whole, atomically). */
export class HouseholdRooms {
  readonly #file: string;
  #rooms: HouseholdRoom[] = [];
  readonly #busy = new Map<string, AbortController>();

  constructor(ownerDir: string) {
    this.#file = join(ownerDir, HOUSEHOLD_ROOMS_FILE);
    if (existsSync(this.#file)) {
      try {
        const j = JSON.parse(readFileSync(this.#file, 'utf8')) as { rooms?: HouseholdRoom[] };
        this.#rooms = Array.isArray(j.rooms) ? j.rooms.filter((r) => r && typeof r.id === 'string' && Array.isArray(r.seats)) : [];
      } catch {
        this.#rooms = [];
      }
    }
  }

  #save(): void {
    writeFileAtomic(this.#file, `${JSON.stringify({ rooms: this.#rooms }, null, 2)}\n`, 0o600);
  }

  get(id: string | null | undefined): HouseholdRoom | undefined {
    const r = this.#rooms.find((x) => x.id === id);
    return r ? structuredClone(r) : undefined;
  }

  /** The rooms one person is in. */
  forSpace(space: string): HouseholdRoom[] {
    return this.#rooms.filter((r) => r.seats.some((s) => s.space === space)).map((r) => structuredClone(r));
  }

  add(room: HouseholdRoom): HouseholdRoom {
    this.#rooms.push(structuredClone(room));
    this.#save();
    return this.get(room.id)!;
  }

  update(id: string, patch: Partial<Pick<HouseholdRoom, 'title' | 'turnStyle' | 'banter' | 'next' | 'disclosedAt' | 'seats'>>): HouseholdRoom | undefined {
    const r = this.#rooms.find((x) => x.id === id);
    if (!r) return undefined;
    if (patch.title !== undefined) r.title = patch.title;
    if (patch.turnStyle !== undefined) r.turnStyle = patch.turnStyle;
    if (patch.banter !== undefined) r.banter = clampBanter(patch.banter);
    if (patch.next !== undefined) r.next = patch.next;
    if (patch.disclosedAt !== undefined) r.disclosedAt = { ...patch.disclosedAt };
    if (patch.seats !== undefined) r.seats = patch.seats.map((s) => ({ ...s }));
    this.#save();
    return this.get(id);
  }

  markDisclosed(id: string, seat: string, at: Date): void {
    const r = this.#rooms.find((x) => x.id === id);
    if (!r) return;
    r.disclosedAt = { ...r.disclosedAt, [seat]: at.toISOString() };
    this.#save();
  }

  /** A person's space is gone (deleted): their seats go; the room stays for the others. */
  dropSpace(space: string): void {
    let hit = false;
    for (const r of this.#rooms) {
      const n = r.seats.length;
      r.seats = r.seats.filter((s) => s.space !== space);
      if (r.seats.length !== n) hit = true;
    }
    if (hit) this.#save();
  }

  isBusy(id: string): boolean {
    return this.#busy.has(id);
  }
  setBusy(id: string, ctl: AbortController | null): void {
    if (ctl) this.#busy.set(id, ctl);
    else this.#busy.delete(id);
  }
  stop(id: string): boolean {
    const c = this.#busy.get(id);
    c?.abort();
    return Boolean(c);
  }
}

// ---- the server's one store and directory (set by main.ts; tests set their own). Unset = no household rooms. ----
let store: HouseholdRooms | undefined;
let directory: HouseholdDirectory | undefined;
export function setHouseholdRooms(s: HouseholdRooms | undefined, d: HouseholdDirectory | undefined): void {
  store = s;
  directory = d;
}
export function householdRooms(): { store: HouseholdRooms; dir: HouseholdDirectory } | undefined {
  return store && directory ? { store, dir: directory } : undefined;
}

const personOf = (d: HouseholdDirectory, space: string) => d.people().find((p) => p.space === space);
const people = (r: HouseholdRoom) => [...new Set(r.seats.map((s) => s.space))];

/** The people another person may start a room with (names only; never hosted friends). */
export function householdPeople(d: HouseholdDirectory, me: string): { space: string; name: string; child?: true }[] {
  return d.people().filter((p) => p.space !== me).map((p) => ({ space: p.space, name: p.name, ...(p.child ? { child: true as const } : {}) }));
}

/** Gives each new seat her own copy of the room (or her old one again) and a line in every copy. */
function seatCopies(d: HouseholdDirectory, room: HouseholdRoom, added: Seat[], removed: Seat[]): void {
  for (const s of added) {
    const a = personOf(d, s.space)?.app(s.companion);
    if (a && !a.store.findChannelConversation(GROUP_CHANNEL, room.id)) a.store.createConversation({ title: room.title, channel: GROUP_CHANNEL, channelKey: room.id, private: false });
  }
  if (!added.length && !removed.length) return;
  const copies = [...room.seats, ...removed].flatMap((s) => {
    const a = personOf(d, s.space)?.app(s.companion);
    const c = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
    return a && c ? [{ a, c }] : [];
  });
  for (const [list, key] of [[added, JOINED], [removed, LEFT]] as const) {
    for (const s of list) {
      const name = personOf(d, s.space)?.app(s.companion)?.persona.name ?? '?';
      for (const { a, c } of copies) roomNotice(a, c.id, key, { name });
    }
  }
}

/** A child may be in a room only when a parent put them there (or a parent is the one adding them). */
function checkKids(d: HouseholdDirectory, by: string, spaces: string[]): void {
  if (personOf(d, by)?.child) throw new HouseholdRoomError(403, en('A parent turned this off for you.'));
  for (const sp of spaces) if (sp !== by && personOf(d, sp)?.child && !d.isParent(by)) throw new HouseholdRoomError(403, en('Only a parent can add a child to a group chat.'));
}

/** Own companions from a request: 1 to 4 of this person's own. */
function ownSeats(d: HouseholdDirectory, space: string, ids: unknown): Seat[] {
  const p = personOf(d, space);
  const list = Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
  if (!p || list.length < 1 || list.length > MAX_OWN) throw new HouseholdRoomError(400, en('Pick 1 to 4 of your companions.'));
  if (list.some((c) => !p.app(c))) throw new HouseholdRoomError(400, en('No such companion.'));
  return list.map((companion) => ({ space, companion }));
}

/**
 * A new household room: the one starting it brings 1 to 4 of their own companions, every other
 * person comes with their main companion (they can change who they bring, or leave, from their side).
 */
export function createHouseholdRoom(s: HouseholdRooms, d: HouseholdDirectory, by: string, body: Record<string, unknown>, now: Date): { room: HouseholdRoom; copies: Record<string, string> } {
  const mine = ownSeats(d, by, body.companions);
  const others = Array.isArray(body.people) ? [...new Set(body.people.map(String))].filter((x) => x !== by) : [];
  if (others.length + 1 < MIN_PEOPLE) throw new HouseholdRoomError(400, en('Pick at least one other person.'));
  const seats: Seat[] = [...mine];
  for (const sp of others) {
    const p = personOf(d, sp);
    const main = p?.companions()[0];
    if (!p || !main) throw new HouseholdRoomError(400, en('No such person.'));
    seats.push({ space: sp, companion: main });
  }
  if (seats.length > MAX_SEATS) throw new HouseholdRoomError(400, en('A group chat can have up to 6 companions.'));
  checkKids(d, by, others);
  const turnStyle: TurnStyle = (TURN_STYLES as readonly string[]).includes(String(body.turnStyle)) ? (String(body.turnStyle) as TurnStyle) : 'fits';
  const room = s.add({ id: randomUUID(), title: cleanTitle(body.title, 'Group chat'), seats, turnStyle, banter: clampBanter(body.banter), createdAt: now.toISOString(), createdBy: by, next: 0, disclosedAt: {} });
  seatCopies(d, room, seats, []);
  const copies: Record<string, string> = {};
  for (const st of seats) {
    const c = personOf(d, st.space)?.app(st.companion)?.store.findChannelConversation(GROUP_CHANNEL, room.id);
    if (c) copies[seatId(st)] = c.id;
  }
  return { room, copies };
}

/** Changes a room from one person's side: the title and turn style, or which of their own companions are in it. */
export function changeHouseholdRoom(s: HouseholdRooms, d: HouseholdDirectory, room: HouseholdRoom, by: string, body: Record<string, unknown>): HouseholdRoom {
  if (!room.seats.some((x) => x.space === by)) throw new HouseholdRoomError(403, en('You are not in this group chat.'));
  if (s.isBusy(room.id)) throw new HouseholdRoomError(409, en('The group is still answering. Wait for them or press Stop.'));
  let next = room;
  if (body.members !== undefined) {
    const mine = ownSeats(d, by, body.members);
    const added = mine.filter((m) => !room.seats.some((x) => seatId(x) === seatId(m)));
    const removed = room.seats.filter((x) => x.space === by && !mine.some((m) => seatId(m) === seatId(x)));
    // Everyone keeps their place (and colour); new companions come at the end.
    const seats = [...room.seats.filter((x) => !removed.includes(x)), ...added];
    if (seats.length > MAX_SEATS) throw new HouseholdRoomError(400, en('A group chat can have up to 6 companions.'));
    const disclosedAt = Object.fromEntries(Object.entries(room.disclosedAt).filter(([k]) => !added.some((a) => seatId(a) === k)));
    next = s.update(room.id, { seats, disclosedAt, next: 0 })!;
    seatCopies(d, next, added, removed);
  }
  const title = body.title !== undefined ? cleanTitle(body.title, next.title) : undefined;
  const turnStyle = body.turnStyle !== undefined && (TURN_STYLES as readonly string[]).includes(String(body.turnStyle)) ? (String(body.turnStyle) as TurnStyle) : undefined;
  if (title || turnStyle || body.banter !== undefined) next = s.update(room.id, { ...(title ? { title } : {}), ...(turnStyle ? { turnStyle } : {}), ...(body.banter !== undefined ? { banter: clampBanter(body.banter) } : {}) })!;
  if (title && title !== room.title) {
    for (const st of next.seats) {
      const a = personOf(d, st.space)?.app(st.companion);
      const c = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
      if (a && c) a.store.updateConversation(c.id, { title });
    }
  }
  return next;
}

/** One person leaves: their companions stop answering there; every copy (theirs too) keeps what was said. */
export function leaveHouseholdRoom(s: HouseholdRooms, d: HouseholdDirectory, room: HouseholdRoom, by: string): HouseholdRoom {
  if (!room.seats.some((x) => x.space === by)) throw new HouseholdRoomError(403, en('You are not in this group chat.'));
  if (s.isBusy(room.id)) throw new HouseholdRoomError(409, en('The group is still answering. Wait for them or press Stop.'));
  const removed = room.seats.filter((x) => x.space === by);
  const next = s.update(room.id, { seats: room.seats.filter((x) => x.space !== by), next: 0 })!;
  seatCopies(d, next, [], removed);
  return next;
}

/** The strictest child profile among the people (the youngest age band). */
function strictestKid(ps: HouseholdPerson[]): ChildProfile | undefined {
  const kids = ps.map((p) => p.child).filter((c): c is ChildProfile => Boolean(c));
  kids.sort((a, b) => AGE_BANDS.indexOf(bandOf(a.band)) - AGE_BANDS.indexOf(bandOf(b.band)));
  return kids[0];
}

/** The room as the apps see it, from one person's side. */
export function householdRoomView(d: HouseholdDirectory, room: HouseholdRoom, viewer: string) {
  return {
    id: room.id,
    title: room.title,
    turnStyle: room.turnStyle,
    banter: room.banter,
    private: false,
    createdAt: room.createdAt,
    household: true,
    people: people(room).map((sp) => ({ space: sp, name: personOf(d, sp)?.name ?? '?', me: sp === viewer })),
    members: room.seats.map((s, i) => {
      const p = personOf(d, s.space);
      const a = p?.app(s.companion);
      return { id: seatId(s), name: a?.persona.name ?? '?', color: i, person: p?.name ?? '?', ...(s.space === viewer ? { mine: true } : {}), ...(a ? {} : { gone: true }) };
    }),
    links: [],
  };
}

/**
 * One round in a household room, as runGroupRound takes it: every seat's companion with her own copy,
 * a GroupRoom-shaped view (members are seat ids), the sender's side and the kid-safe profile.
 */
export function householdRound(s: HouseholdRooms, d: HouseholdDirectory, room: HouseholdRoom, sender: string, senderCompanion: string): { room: GroupRoom; rooms: { markDisclosed: HouseholdRooms['markDisclosed']; update: (id: string, patch: { next: number }) => unknown }; members: RoundMember[]; viewerId: string; household: HouseholdRound; people: number } {
  const ps = d.people();
  const inRoom = ps.filter((p) => room.seats.some((x) => x.space === p.space));
  const members = room.seats.flatMap((st, i): RoundMember[] => {
    const p = inRoom.find((x) => x.space === st.space);
    const a = p?.app(st.companion);
    const c = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
    const id = seatId(st);
    return p && a && c ? [{ id, app: a, convId: c.id, person: st.space, speaker: { id, name: a.persona.name, color: i, person: p.name } }] : [];
  });
  const kid = strictestKid(inRoom);
  const view: GroupRoom = { id: room.id, title: room.title, members: members.map((m) => m.id), turnStyle: room.turnStyle, banter: room.banter, private: false, createdAt: room.createdAt, next: room.next, disclosedAt: room.disclosedAt };
  return {
    room: view,
    rooms: { markDisclosed: (id, seat, at) => s.markDisclosed(id, seat, at), update: (id, patch) => s.update(id, { next: patch.next }) },
    members,
    viewerId: seatId({ space: sender, companion: senderCompanion }),
    household: { sender, names: Object.fromEntries(inRoom.map((p) => [p.space, p.name])), ...(kid ? { kidSafe: kid } : {}), kids: inRoom.filter((p) => p.child).map((p) => p.name) },
    people: new Set(members.map((m) => m.person)).size,
  };
}

/** The companion behind a seat id, for her face on a bubble: only one who shares a household room with the viewer. */
export function seatApp(viewer: string, id: string): AppContext | undefined {
  const h = householdRooms();
  const at = id.indexOf(':');
  if (!h || at < 1) return undefined;
  const seat = { space: id.slice(0, at), companion: id.slice(at + 1) };
  const shared = h.store.forSpace(viewer).some((r) => r.seats.some((x) => seatId(x) === id));
  return shared ? personOf(h.dir, seat.space)?.app(seat.companion) : undefined;
}
