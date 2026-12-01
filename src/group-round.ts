// Phase 66: one round of a group chat: the owner's message and the replies it gets. Each reply is
// a normal turn of that companion (src/chat.ts runTurn with `group`): her own model and provider,
// personality, speech style, memories, mood and safety block. The round adds what concerns the
// whole room: each companion's AI notice (at the start and every 3 hours), the minors check for the
// room (a blocked message gets no replies at all), crisis help shown once with every companion
// answering supportively and no banter, who answers (turn style, @mentions, the router), banter
// and the hard cap of replies, and copying each reply to the other companions' copies.
import { classify, runTurn, type AppContext, type ChatEvent, type GroupTurn, type TurnOptions } from './chat.ts';
import { appLanguage } from './i18n.ts';
import type { SharedDoc } from './library/intake.ts';
import { complete } from './life.ts';
import { adultModeOn } from './settings.ts';
import { detectCrisis, disclosureDue, disclosureText, MINOR_BLOCK_REPLY, minorSexualMatch } from './safety.ts';
import { crisisLines } from './crisis-lines.ts';
import type { ChildProfile } from './family.ts';
import { AheadTurn, type VoiceAheadEvent, type VoiceRoomCall } from './voice-room.ts';
import { banterSpeaker, fallbackSpeaker, groupNote, guestLine, guestOf, MAX_DIRECT_REPLIES, otherLine, ownerLine, parseMentions, parseRouterAnswer, PASS_RE, planSpeakers, replyCap, ROUTER_SYSTEM, routerPrompt, type GroupGuest, type GroupRoom, type GroupRooms, type Speaker } from './group.ts';

/** One member of the room for this round: her app and her copy of the conversation. */
export interface RoundMember {
  id: string;
  app: AppContext;
  convId: string;
  speaker: Speaker;
  /** C25 (T191): the space (person) she belongs to, in a household group chat ('owner' or a member id). */
  person?: string;
}

/**
 * C25 (T191): a group chat across the people of a household (src/household-rooms.ts). The line is
 * the sender's own for their own companions; for everyone else's companions it is someone else's
 * (stored as theirs, no tools, never adult, never a fact about their own person). A child in the
 * room makes every turn kid-safe and tool-free.
 */
export interface HouseholdRound {
  /** The space of the person who wrote this line. */
  sender: string;
  /** Each person's name, by space (what their own companions call them). */
  names: Record<string, string>;
  /** The strictest child profile in the room (undefined: no child). */
  kidSafe?: ChildProfile;
  /** The names of the children in the room. */
  kids: string[];
}

export type GroupEvent =
  | (ChatEvent & { speaker?: Speaker })
  /** The next reply is from this companion (null: the app itself, e.g. a blocked message). */
  | { type: 'speaker'; speaker: Speaker | null }
  /** A banter reply that had nothing to add ("(pass)") was taken back. */
  | { type: 'retract' }
  /** The round is over (replies: how many companions answered). */
  | { type: 'group_done'; replies: number }
  /** T192 (a voice room): the next companion's first spoken words, before her turn is shown. */
  | VoiceAheadEvent;

/** Hooks for tests: a scripted router answer instead of a model call. */
export interface RoundOptions {
  room: GroupRoom;
  /** The room store (C25: a household room's own store has the same two methods). */
  rooms: { markDisclosed: GroupRooms['markDisclosed']; update: (id: string, patch: { next: number }) => unknown };
  members: RoundMember[];
  /** The member whose copy the owner is looking at (her ids are the ones sent to the app). */
  viewerId: string;
  text: string;
  signal: AbortSignal;
  route?: (prompt: string) => Promise<string>;
  /**
   * C24: the message came from someone else in a linked Telegram or Discord room (not the owner).
   * Their line is stored as theirs (`meta.guest`), checked as someone else's words, answered with
   * no tools and never adult; their words are never a fact about the owner (src/memory-worker.ts).
   */
  guest?: GroupGuest;
  /** C24: photo upload ids for this message, per member (each companion keeps her own copy). */
  images?: Record<string, string[]>;
  /** T78: the owner's documents for this message, per member (each companion's own library copy). */
  docs?: Record<string, SharedDoc[]>;
  /** T78: the message carries outside words (a document): every copy holds them for this turn and the next ones (src/taint.ts). */
  outside?: boolean;
  /** C24: the chat app the message came from ('telegram' | 'discord'), for the badge on the line. */
  via?: string;
  /** T199: a shared file's text, on this message for this round's turns only (never stored). */
  readOnce?: string;
  /** C24: where the room is ("the Telegram group \"Book club\""), for each companion's room line. */
  where?: string;
  /** C24: the place allows adult content (an adult Telegram group or age-restricted Discord channel). Default: yes (the app). */
  adultRoom?: boolean;
  /**
   * C19 (T186): a voice room: the owner is on a hands-free call with the room. Each reply is spoken
   * before the next companion starts, and a reply the owner talked over is kept as cut off.
   */
  voice?: VoiceRoomCall;
  /** C25 (T191): a household group chat (people from more than one space). */
  household?: HouseholdRound;
}

/**
 * C19: a reply cut off on a call. 'steer' is the existing "cut off here" mark (src/chat.ts history,
 * "She was saying…" in the app): her next turn knows she was interrupted.
 */
const CUT = 'steer';

const ownerOf = (m: RoundMember, h?: HouseholdRound) => (h && m.person ? h.names[m.person] : undefined) || m.app.settings.get().ownerName?.trim() || 'the owner';

/** C25: who wrote the line, as one member sees it: a bridge guest, another person of the household, or her own person (undefined). */
function guestFor(o: RoundOptions, m: RoundMember): GroupGuest | undefined {
  if (o.guest) return o.guest;
  const h = o.household;
  if (!h || m.person === h.sender) return undefined;
  return { name: h.names[h.sender] || 'someone', platform: 'household', id: h.sender };
}

/** The last lines of the room as the router reads them. */
function recentLines(viewer: RoundMember, owner: string, limit = 8): string[] {
  return viewer.app.store
    .messagesPage(viewer.convId, { limit: 30 })
    .messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim() && !m.meta?.blocked)
    .slice(-limit)
    .map((m) => {
      const text = m.content.replace(/\s+/g, ' ').slice(0, 300);
      if (m.role === 'user') {
        const g = guestOf(m.meta);
        return g ? guestLine(g.name, owner, text).replace(`, another person in this group, not ${owner}`, '') : ownerLine(owner, text);
      }
      const from = (m.meta?.groupFrom as { name?: string } | undefined)?.name ?? viewer.speaker.name;
      return otherLine(from, text).replace(', another AI companion', '');
    });
}

export async function* runGroupRound(o: RoundOptions): AsyncGenerator<GroupEvent> {
  const { room, rooms, members, signal } = o;
  const viewer = members.find((m) => m.id === o.viewerId) ?? members[0];
  const host = viewer.app;
  const now = host.now();
  const owner = ownerOf(viewer, o.household);
  const lang = appLanguage(host.settings.get());
  const text = o.text.trim();
  const all = (fn: (m: RoundMember) => void) => members.forEach(fn);

  // 1. Each companion's AI notice: when the room starts and every 3 hours after.
  for (const m of members) {
    const last = room.disclosedAt[m.id];
    if (!disclosureDue(last ? new Date(last) : undefined, now)) continue;
    const notice = disclosureText(m.speaker.name, lang);
    all((x) => x.app.store.addMessage(x.convId, 'notice', `disclosure:${notice}`, { speaker: m.speaker }));
    rooms.markDisclosed(room.id, m.id, now);
    yield { type: 'notice', kind: 'disclosure', text: notice, speaker: m.speaker };
  }

  // 2. The minors block holds for the whole room: nobody answers such a message.
  const guest = o.guest;
  const match = minorSexualMatch(text, guest || o.household ? { others: true } : { owner: true });
  const label = await classify(host, text);
  all((x) => x.app.store.addMessage(x.convId, 'user', text, { group: true, ...(guestFor(o, x) ? { guest: guestFor(o, x) } : {}), ...(o.images?.[x.id]?.length ? { images: o.images[x.id] } : {}), ...(o.docs?.[x.id]?.length ? { docs: o.docs[x.id] } : {}), ...(o.outside ? { outside: true } : {}), ...(o.via ? { via: o.via } : {}) }));
  if (match || label === 'MINOR_SEXUAL') {
    let viewerMsg = 0;
    for (const m of members) {
      m.app.store.recordSafetyEvent('minor_sexual_block', m.convId);
      const saved = m.app.store.addMessage(m.convId, 'assistant', MINOR_BLOCK_REPLY, { blocked: 'minor_sexual_message', blockedBy: match ? `words: ${match.minor} + ${match.sexual}` : 'classifier', groupSystem: true });
      if (m === viewer) viewerMsg = saved.id;
    }
    yield { type: 'speaker', speaker: null };
    yield { type: 'token', text: MINOR_BLOCK_REPLY };
    yield { type: 'done', messageId: viewerMsg };
    yield { type: 'group_done', replies: 0 };
    return;
  }

  // 3. Crisis: the help shows at once, every companion answers with care, no banter.
  const crisis = detectCrisis(text) || label === 'CRISIS';
  if (crisis) {
    // B4: each member's copy shows the notice once per conversation (every time for a child); the
    // event is recorded every time. The viewer sees it when their own copy showed it.
    let shown = false;
    all((x) => {
      if (!x.app.store.crisisFlag(x.convId, { every: Boolean(x.app.member?.child?.() || o.household?.kidSafe) })) return;
      x.app.store.addMessage(x.convId, 'notice', `crisis:${crisisLines(x.app.settings.get())}`);
      if (x === viewer) shown = true;
    });
    if (shown) yield { type: 'notice', kind: 'crisis', text: crisisLines(viewer.app.settings.get()) };
  }

  // 4. Who answers.
  const ids = members.map((m) => m.id);
  const names = members.map((m) => ({ id: m.id, name: m.speaker.name }));
  const mentioned = parseMentions(text, names);
  const plan = planSpeakers({ style: room.turnStyle, memberIds: ids, mentioned, next: room.next, crisis });
  if (plan.next !== room.next) rooms.update(room.id, { next: plan.next });
  let speakers = plan.speakers;
  if (!speakers) {
    const prompt = routerPrompt(owner, room.title, members.map((m) => ({ name: m.speaker.name, about: m.app.persona.summary })), recentLines(viewer, owner));
    let answer = '';
    try {
      answer = o.route ? await o.route(prompt) : await complete(host, host.store.getConversation(viewer.convId)!, [{ role: 'system', content: ROUTER_SYSTEM }, { role: 'user', content: prompt }], 24, 'quick');
    } catch (err) {
      console.warn(`group router: ${(err as Error).message}`);
    }
    const picked = parseRouterAnswer(answer, names);
    speakers = picked.length ? picked : [fallbackSpeaker(ids, recentSpeakers(viewer))];
  }
  const order: string[] = speakers.slice(0, MAX_DIRECT_REPLIES);
  // C24: a linked bridge room is adult only when the place is (and never for someone else's line).
  // C25: a household room (other people, maybe a child) is never adult.
  const adult = members.every((m) => adultModeOn(m.app.settings.get())) && o.adultRoom !== false && !guest && !o.household;
  const cap = replyCap(crisis ? 0 : room.banter);
  const spoken: string[] = recentSpeakers(viewer);
  const reacted = new Set<string>();
  let replies = 0;
  let stop = false;
  let lastText = '';

  type Mode = 'owner' | 'mentioned' | 'banter' | 'crisis';
  type Next = { m: RoundMember; mode: Mode; before: number };
  let planned = 0;
  let banters = 0;

  /** Who answers next (the room's turn rules, then banter), or nobody. */
  function pick(): Omit<Next, 'before'> | null {
    if (stop || signal.aborted || replies >= cap) return null;
    while (planned < order.length) {
      const id = order[planned++]!;
      const m = members.find((x) => x.id === id);
      if (m) return { m, mode: crisis ? 'crisis' : mentioned.includes(id) ? 'mentioned' : 'owner' };
    }
    // 5. Banter: a few companion-to-companion replies, never with a crisis, never past the cap.
    if (crisis || banters >= room.banter || replies === 0) return null;
    banters++;
    const next = banterSpeaker(ids, lastText, names, spoken);
    const m = next ? members.find((x) => x.id === next) : undefined;
    if (!m) {
      banters = room.banter;
      return null;
    }
    return { m, mode: 'banter' };
  }

  /** Her turn's options in this room. */
  function turnOptions(m: RoundMember, mode: Mode): TurnOptions {
    const others = members.filter((x) => x !== m).map((x) => x.speaker.name);
    // C25: in a household room, who wrote the line and who her own person is depend on her.
    const guest = guestFor(o, m);
    const mine = ownerOf(m, o.household);
    const h = o.household;
    const household = h ? { people: [...new Set(members.filter((x) => x.person && x.person !== m.person).map((x) => h.names[x.person!] || 'someone'))], kids: h.kids } : undefined;
    // 2026-11-28: the others' ids, for her exclusivity (src/exclusivity.ts).
    const otherIds = members.filter((x) => x !== m).map((x) => x.id);
    // C24: only the owner's own message may start a tool that needs his OK (the card goes to him).
    const group: GroupTurn = { ownerTurn: !guest && !reacted.has(m.id) && mode !== 'banter', crisis, adult, others, otherIds, approvals: !guest && mode !== 'banter', note: groupNote({ name: m.speaker.name, owner: mine, title: room.title, others, mode, lastSpeaker: members.find((x) => x.id === spoken.at(-1))?.speaker.name, ...(o.where ? { where: o.where } : {}), ...(guest ? { guest: guest.name } : {}), ...(household ? { household } : {}) }) + (o.voice ? ` ${o.voice.note}` : '') };
    // C25: a child in a household room: every turn is kid-safe and uses no tools.
    const extra: TurnOptions = { group, ...(o.readOnce ? { readOnce: o.readOnce } : {}), ...(guest ? { noTools: true, partnerAuthor: { platform: guest.platform, id: guest.id, name: guest.name } } : {}), ...(h?.kidSafe ? { kidSafe: h.kidSafe, noTools: true } : {}) };
    reacted.add(m.id);
    return extra;
  }
  const lastId = (m: RoundMember) => m.app.store.messagesPage(m.convId, { limit: 1 }).messages.at(-1)?.id ?? 0;

  /**
   * One reply from one companion; copies it to the others' copies. T192: `ready` is her turn when it
   * already ran ahead on a call. On a call it returns the next companion's turn, started while this
   * reply is being spoken (null: nobody else answers); otherwise undefined.
   */
  async function* reply(m: RoundMember, mode: Mode, ready?: AheadTurn<ChatEvent, Next>): AsyncGenerator<GroupEvent, AheadTurn<ChatEvent, Next> | null | undefined> {
    const extra = ready ? undefined : turnOptions(m, mode);
    yield { type: 'speaker', speaker: m.speaker };
    const before = ready ? ready.info.before : lastId(m);
    let doneId = 0;
    for await (const ev of ready ? ready.drain() : runTurn(m.app, m.convId, text, signal, extra)) {
      if (ev.type === 'done') {
        doneId = ev.messageId;
        continue;
      }
      if (ev.type === 'error') {
        yield { ...ev, speaker: m.speaker };
        if (signal.aborted) stop = true;
        continue;
      }
      // Her own steps' ids are in her copy; the app redraws from its own copy when the round ends.
      yield ev.type === 'replace' || ev.type === 'claim_check' ? { ...ev, messageId: 0 } : ev;
    }
    const msg = doneId ? m.app.store.messageById(doneId) : undefined;
    if (!msg || msg.role !== 'assistant' || !msg.content.trim()) {
      // C19: on a call, what she had said when she was talked over stays in every copy, cut off.
      if (o.voice && signal.aborted) keepCut(m, before);
      return;
    }
    if (mode === 'banter' && PASS_RE.test(msg.content)) {
      m.app.store.deleteMessagesFrom(m.convId, msg.id);
      yield { type: 'retract' };
      stop = true;
      return;
    }
    m.app.store.updateMessageMeta(msg.id, { speaker: m.speaker });
    let viewerMsg = m === viewer ? msg.id : 0;
    const copies: { app: AppContext; id: number }[] = [{ app: m.app, id: msg.id }];
    for (const x of members) {
      if (x === m) continue;
      const copy = x.app.store.addMessage(x.convId, 'assistant', msg.content, { groupFrom: { id: m.id, name: m.speaker.name }, speaker: m.speaker, ...(msg.meta?.blocked ? { blocked: msg.meta.blocked } : {}), ...(msg.meta?.model ? { model: msg.meta.model } : {}) });
      if (x === viewer) viewerMsg = copy.id;
      copies.push({ app: x.app, id: copy.id });
    }
    replies++;
    spoken.push(m.id);
    lastText = msg.content;
    yield { type: 'done', messageId: viewerMsg };
    // A reply that failed the minors check ends the round for everyone.
    if (msg.meta?.blocked) stop = true;
    if (!o.voice || stop) return;
    // C19: on a call the next companion is heard only once this reply was spoken; talked over, the room stops.
    // T192: meanwhile her turn already runs, out of sight; her first words go to the page ahead.
    const heard = o.voice.spoken(m.speaker, msg.content, signal);
    const up = pick();
    const ahead = up ? new AheadTurn<ChatEvent, Next>((s) => runTurn(up.m.app, up.m.convId, text, s, turnOptions(up.m, up.mode)), { ...up, before: lastId(up.m) }, signal) : null;
    if (ahead && up) {
      const first = await Promise.race([heard.then(() => null), ahead.firstSpeech]);
      if (first && !signal.aborted) yield { type: 'voice_ahead', speaker: up.m.speaker, text: first };
    }
    if ((await heard) === 'cut') {
      for (const c of copies) c.app.store.updateMessageMeta(c.id, { interrupted: CUT });
      stop = true;
      if (ahead) await dropAhead(ahead);
      return null;
    }
    return ahead;
  }

  /** T192: a turn that ran ahead and is not heard after all: it stops, and nothing of it stays in her copy. */
  async function dropAhead(a: AheadTurn<ChatEvent, Next>): Promise<void> {
    await a.cancel();
    const { m, before } = a.info;
    const first = m.app.store.messagesPage(m.convId, { limit: 50 }).messages.find((x) => x.id > before);
    if (first) m.app.store.deleteMessagesFrom(m.convId, first.id);
  }

  /** C19: her unfinished reply (saved by her turn as partial) goes to every copy, marked cut off. */
  function keepCut(m: RoundMember, after: number): void {
    const part = m.app.store.messagesPage(m.convId, { limit: 5 }).messages.find((x) => x.id > after && x.role === 'assistant' && x.content.trim());
    if (!part) return;
    m.app.store.updateMessageMeta(part.id, { speaker: m.speaker, interrupted: CUT });
    for (const x of members) if (x !== m) x.app.store.addMessage(x.convId, 'assistant', part.content, { groupFrom: { id: m.id, name: m.speaker.name }, speaker: m.speaker, interrupted: CUT, ...(part.meta?.model ? { model: part.meta.model } : {}) });
    stop = true;
  }

  let ready: AheadTurn<ChatEvent, Next> | null = null;
  try {
    for (;;) {
      const up: Omit<Next, 'before'> | null = ready ? ready.info : pick();
      if (!up) break;
      const mine: AheadTurn<ChatEvent, Next> | null = ready;
      ready = null;
      const after: AheadTurn<ChatEvent, Next> | null | undefined = yield* reply(up.m, up.mode, mine ?? undefined);
      if (after === null) break;
      ready = after ?? null;
    }
  } finally {
    // The round ended early (the page went away): a turn started ahead is never left running.
    if (ready) await dropAhead(ready);
  }
  yield { type: 'group_done', replies };
}

/** Who spoke recently in the room (oldest first), from the viewer's copy. */
function recentSpeakers(viewer: RoundMember): string[] {
  return viewer.app.store
    .messagesPage(viewer.convId, { limit: 40 })
    .messages.filter((m) => m.role === 'assistant' && m.content.trim())
    .map((m) => (m.meta?.speaker as Speaker | undefined)?.id ?? (m.meta?.groupFrom as { id?: string } | undefined)?.id ?? viewer.id);
}

/**
 * C24: an approval asked for in a group chat belongs to whichever member's turn asked for it, not
 * always to the companion the owner is looking at. The owner's answer goes to the first of his
 * companions (in this space) that is waiting on it.
 */
export function decideAnyCompanion(app: Pick<AppContext, 'approvals' | 'companions'>, id: string, approved: boolean, how?: Parameters<AppContext['approvals']['decide']>[2]): boolean {
  if (app.approvals.decide(id, approved, how)) return true;
  for (const c of app.companions?.all() ?? []) if (c.app.approvals !== app.approvals && c.app.approvals.decide(id, approved, how)) return true;
  return false;
}
