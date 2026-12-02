// T206: her Telegram bot in more than one group, each with its own setup (Settings → Telegram →
// Groups), the same way as Discord servers (src/bridges/discord-servers.ts): answer people there or
// not, her name and @all, her role there, a knowledge note, and a web lookup for people's questions.
// A group without an entry follows the main switches exactly as before.
import type { TelegramSettings } from './telegram.ts';
import { cleanPlace, MAX_PLACES, setsSomething, type PlaceSetup } from './place-setup.ts';

export interface TelegramGroup extends PlaceSetup {
  /** @all / @everyone call her here (undefined = as the main switch). */
  answerEveryone?: boolean;
}

/** A group's chat ID (supergroups are negative: -100…). */
const CHAT_ID = /^-?\d{3,20}$/;

/** The settings page's list, checked: real chat IDs, known values, texts capped; entries that change nothing are dropped. */
export function cleanGroups(v: unknown): TelegramGroup[] {
  if (!Array.isArray(v)) return [];
  const out: TelegramGroup[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = String(r.id ?? '').trim();
    if (!CHAT_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const g: TelegramGroup = cleanPlace(r, id);
    if (typeof r.answerEveryone === 'boolean') g.answerEveryone = r.answerEveryone;
    if (setsSomething(g)) out.push(g);
    if (out.length >= MAX_PLACES) break;
  }
  return out;
}

export function groupOf(cfg: TelegramSettings, chatId: string | number | undefined): TelegramGroup | undefined {
  return chatId === undefined ? undefined : (cfg.groups ?? []).find((g) => g.id === String(chatId));
}

/**
 * The settings for one group message: the main switches with this group's own setup on top. A group
 * without an entry (and every private chat) gets the main switches unchanged (the same object).
 */
export function forGroup(cfg: TelegramSettings, chatId: string | number): TelegramSettings {
  const g = groupOf(cfg, chatId);
  if (!g) return cfg;
  return {
    ...cfg,
    allowOthers: g.answer === 'off' ? false : g.answer === 'on' ? true : cfg.allowOthers,
    ...(g.answerName !== undefined ? { answerName: g.answerName } : {}),
    ...(g.answerEveryone !== undefined ? { answerEveryone: g.answerEveryone } : {}),
  };
}

/** The link that adds her bot to a group (Telegram asks which group). */
export function groupInviteUrl(botUsername: string | null | undefined): string | null {
  return botUsername && /^\w{3,64}$/.test(botUsername) ? `https://t.me/${botUsername}?startgroup=true` : null;
}
