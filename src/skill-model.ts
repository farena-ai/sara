// T124 (G19, owner request 2026-11-30): a skill can name the model it runs on.
//
// - The model is stored on the skill (skills.model, src/skill-store.ts): a provider and model, or a
//   name she resolves against what is connected when the skill runs. NULL (every existing skill) is
//   "Same as the chat".
// - It is set from the owner's words without an extra model call: skill_update / skill_save get a
//   `model` field the model fills from what he said; `parseSkillModelAsk` reads the plain words as a
//   backup inside those tools, and `/learn … and use gpt-5 for it` is read by `splitLearnModel`.
// - Running: when a skill is loaded in a turn (up front, or with skill_use), the turn's next steps go
//   to the skill's model (`skillModelStep`, called once per step from runTurnInner); the chat's own
//   chain stays behind it as the fallback, and the next turn starts on the chat's model again.
// - A model that isn't connected, a paid-by-use model past the spend limit, a private chat or
//   "Nothing leaves this computer" with a model outside it: one line, and the chat's model does the
//   skill's steps (never a failure). A never-stored chat has no skills, so nothing here runs there.
import { autoCandidates, spendLimitHit } from './auto-route.ts';
import { resolveChain, type AppContext, type ChatEvent, type ModelChoice } from './chat.ts';
import { en, fill } from './i18n.ts';
import { debugLine } from './log.ts';
import { isCloudModelName } from './model-names.ts';
import { privateLocalOn } from './net-guard.ts';
import { onThisComputer } from './private-local.ts';
import { matchModelName, type NamedModel } from './route-resolve.ts';
import type { SkillModelRef, SkillView } from './skill-store.ts';
import type { Conversation } from './store.ts';
import { billingOf } from './usage.ts';

/** The connected models a name is matched against (no network: settings, the model lists already read). */
export function connectedModels(app: AppContext): NamedModel[] {
  const s = app.settings.get();
  const out: NamedModel[] = [];
  let cands: ReturnType<typeof autoCandidates> = [];
  try {
    cands = autoCandidates(app);
  } catch {
    /* no list */
  }
  for (const c of cands) {
    const p = s.providers.find((x) => x.id === c.providerId);
    if (!p) continue;
    const isDefault = p.defaultModel === c.model || (s.defaultProviderId === p.id && s.defaultModel === c.model);
    out.push({ providerId: p.id, label: p.label, kind: p.kind, model: c.model, ...(isDefault ? { isDefault: true } : {}) });
  }
  return out;
}

/** A model name the owner used to mean "the chat's own model again". */
export const CLEAR_WORDS = /^\s*(?:|none|no|off|null|default|chat|same|same as (?:the )?chat|the chat'?s(?: own)?(?: model)?|chat model|clear|reset|remove)\s*$/i;

/** What a model name the owner gave means now: a connected model, a name kept for later, or "the chat's". */
export function refFor(app: AppContext, name: string): { ref: SkillModelRef | null; matched?: NamedModel } {
  if (CLEAR_WORDS.test(name)) return { ref: null };
  const hit = matchModelName(connectedModels(app), name);
  return hit ? { ref: { providerId: hit.providerId, model: hit.model }, matched: hit } : { ref: { model: name.trim().replace(/\s+model$/i, '').slice(0, 200) } };
}

/** The connected model a stored ref means now, or undefined (not connected, or its provider is gone). */
export function resolveSkillModel(app: AppContext, ref: SkillModelRef): NamedModel | undefined {
  const s = app.settings.get();
  const all = connectedModels(app);
  if (ref.providerId) {
    const p = s.providers.find((x) => x.id === ref.providerId);
    if (!p) return matchModelName(all, ref.model);
    if (p.needsKey && !app.vault.get(`provider:${p.id}`)) return undefined;
    return all.find((c) => c.providerId === p.id && c.model === ref.model) ?? { providerId: p.id, label: p.label, kind: p.kind, model: ref.model };
  }
  return matchModelName(all, ref.model);
}

/** "Label (model)", or the stored name when it isn't connected. */
export function modelWords(app: AppContext, ref: SkillModelRef): string {
  const m = resolveSkillModel(app, ref);
  return m ? `${m.label} (${m.model})` : ref.model;
}

/** What a tool says after the model of a skill was set or cleared. */
export function setModelReply(name: string, r: { ref: SkillModelRef | null; matched?: NamedModel }): string {
  if (!r.ref) return `Skill "${name}" runs on the chat's model again.`;
  if (r.matched) return `Skill "${name}" now runs on ${r.matched.label} (${r.matched.model}) when she uses it; the chat goes back to its own model after.`;
  return `Skill "${name}" is set to run on "${r.ref.model}", but no connected model matches that name yet: until one does, the chat's model does its steps.`;
}

// ------------------------------------------------------------------------------------------------
// The owner's plain words (the backup when the model left the field empty; /learn)
// ------------------------------------------------------------------------------------------------

const CLEAR_ASK = /\b(?:stop using (?:a |any |the |its )?(?:special |separate |different |own |particular |custom )?model|(?:no|without a?) (?:special|separate|different|custom|own) model|(?:the )?same model as (?:the )?chat|same as the chat|(?:use|run on|uses|runs on) the chat'?s(?: own)? model|(?:clear|remove|drop|reset|forget) (?:the|its) (?:special )?model|back to the chat'?s model)\b/i;
const MODEL = String.raw`([a-z0-9][\w.:/-]*(?:\s+[a-z0-9][\w.:/-]*){0,2}?)`;
const AFTER = String.raw`(?:\s+model)?(?=\s*$|\s*[.,!?;)]|\s+(?:when|whenever|for|each|every|if|from|instead|please|always|so)\b)`;
const VERB_RE = new RegExp(String.raw`\b(?:uses?|using|runs?\s+(?:it\s+)?(?:on|with)|switch(?:es)?\s+to|swap\s+to|change(?:s)?\s+to|go(?:es)?\s+to|put\s+(?:it\s+)?on)\s+(?:the\s+|a\s+)?` + MODEL + AFTER, 'i');
const TO_RE = new RegExp(String.raw`\bmodel\b[^.!?]*?\bto\s+(?:the\s+)?` + MODEL + AFTER, 'i');
const NOT_A_MODEL = /^(?:it|this|that|them|a|an|the|same|special|model|one|skill|chat|its|when|me|you|her)$/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * "update deploy-site so that when it runs it uses the qwen3-coder model", "make my-review skill run on
 * Claude", "stop using a special model for deploy-site", "set the model for deploy-site to gemma4",
 * "have deploy-site use grok when it runs": the skill (one of `names`, the longest that appears) and the
 * model name, or null to go back to the chat's model. Undefined: not such an ask.
 */
export function parseSkillModelAsk(text: string, names: readonly string[]): { skill: string; model: string | null } | undefined {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 600) return undefined;
  const skill = [...names].sort((a, b) => b.length - a.length).find((n) => new RegExp(`(?:^|[^a-z0-9-])${esc(n)}(?:$|[^a-z0-9-])`, 'i').test(t));
  if (!skill) return undefined;
  const rest = t.replace(new RegExp(`(?:the\\s+)?["“']?${esc(skill)}["”']?(?:\\s+skill)?`, 'ig'), ' SKILL ').replace(/\s+/g, ' ');
  if (CLEAR_ASK.test(rest)) return { skill, model: null };
  if (!/\b(?:model|run|runs|use|uses|using|switch|swap|change|put)\b/i.test(rest)) return undefined;
  for (const re of [VERB_RE, TO_RE]) {
    const m = re.exec(rest);
    const name = m?.[1]?.trim();
    if (name && !NOT_A_MODEL.test(name) && name !== 'SKILL' && !/\bSKILL\b/.test(name)) return { skill, model: name };
  }
  return undefined;
}

const LEARN_MODEL = new RegExp(String.raw`\s*,?\s*(?:and\s+)?(?:use|using|run\s+(?:it\s+)?on)\s+(?:the\s+)?` + MODEL + String.raw`(?:\s+model)?(?:\s+for\s+(?:it|this|that|the skill))?\s*[.!]?\s*$`, 'i');

/** /learn's words with "… and use gpt-5 for it" taken off the end: the rest, and the model name. */
export function splitLearnModel(args: string): { args: string; model?: string } {
  const m = LEARN_MODEL.exec(String(args ?? ''));
  if (!m || NOT_A_MODEL.test(m[1]!.trim()) || m.index === 0) return { args };
  return { args: args.slice(0, m.index).trim(), model: m[1]!.trim() };
}

const TOPIC_KEY = (id: number) => `skill-model:topic:${id}`;
/** /learn asked for a model: kept until the topic's skill is written. */
export function rememberTopicModel(app: AppContext, topicId: number, name: string): void {
  app.skills?.kvSet(TOPIC_KEY(topicId), name);
}
/** Called after a learned topic's skill is saved: the model asked for with /learn goes on it (once). */
export function applyTopicModel(app: AppContext, topicId: number, skillName: string | null): void {
  const s = app.skills;
  const want = s?.kvGet(TOPIC_KEY(topicId));
  if (!s || !want || !skillName || !s.get('companion', skillName)) return;
  s.setModel('companion', skillName, refFor(app, want).ref);
  s.db.prepare('DELETE FROM memory_kv WHERE key = ?').run(TOPIC_KEY(topicId));
}

// ------------------------------------------------------------------------------------------------
// Running: the skill's steps on its model
// ------------------------------------------------------------------------------------------------

/**
 * One turn's state: the skills loaded before it (loaded again only through skill_use), those dealt with
 * in this turn, and the last message read for this turn's skill_use calls.
 */
export interface SkillModelTurn {
  before: Set<string>;
  seen: Set<string>;
  after: number;
}
/** `after`: the newest message before this turn's steps (its skill_use calls come after it). */
export function skillModelTurn(turnSkills: Set<string>, autoSkill: string | undefined, after = 0): SkillModelTurn {
  const before = new Set(turnSkills);
  if (autoSkill) before.delete(autoSkill);
  return { before, seen: new Set(), after };
}

/**
 * The skills this turn's skill_use calls named since the last look, including one that answered
 * "already loaded" (a skill used again in a later turn gets its model again). Reads only the new tool rows.
 */
function usedThisTurn(app: AppContext, conversationId: string, st: SkillModelTurn): string[] {
  const out: string[] = [];
  const rows = app.store.db.prepare("SELECT id FROM messages WHERE conversation_id = ? AND id > ? AND role = 'tool' ORDER BY id").all(conversationId, st.after) as { id: number }[];
  for (const { id } of rows) {
    st.after = Math.max(st.after, Number(id));
    const m = app.store.messageById(Number(id));
    const meta = m?.meta as { name?: unknown; status?: unknown; args?: { name?: unknown } } | undefined;
    if (meta?.name !== 'skill_use' || meta.status !== 'ok' || typeof meta.args?.name !== 'string') continue;
    const v = app.skills?.resolve(meta.args.name);
    if (v) out.push(v.name);
  }
  return out;
}

type Use = { choice: ModelChoice } | { note: string; key: string; params: Record<string, string> };

/** Whether a skill's model may answer this turn, and the choice (or the one line why not). */
export function useSkillModel(app: AppContext, conv: Conversation, v: Pick<SkillView, 'name' | 'model'>): Use | undefined {
  if (!v.model) return undefined;
  const say = (key: string, params: Record<string, string>): Use => ({ note: fill(key, params), key, params });
  const m = resolveSkillModel(app, v.model);
  if (!m) return say(en('The skill {skill} is set to run on {model}, which isn\'t connected now, so the chat\'s model does its steps.'), { skill: v.name, model: v.model.model });
  const config = app.settings.get().providers.find((p) => p.id === m.providerId)!;
  const words = `${m.label} (${m.model})`;
  if (conv.private && (!config.local || isCloudModelName(m.model))) return say(en('This chat is private, so the skill {skill} runs on the chat\'s model, not {model}.'), { skill: v.name, model: words });
  if (privateLocalOn() && !onThisComputer(config, m.model)) return say(en('Nothing leaves this computer is on, so the skill {skill} runs on the chat\'s model, not {model}.'), { skill: v.name, model: words });
  if (billingOf(config, m.model) === 'api' && spendLimitHit(app)) return say(en('The spend limit is reached, so the skill {skill} runs on the chat\'s model, not {model}.'), { skill: v.name, model: words });
  try {
    const [first] = resolveChain(app, { ...conv, providerId: m.providerId, model: m.model }, 'turn');
    if (!first || first.provider.config.id !== m.providerId || first.model !== m.model) throw new Error('not this model');
    return { choice: { provider: first.provider, model: first.model, from: 'skill' } };
  } catch (err) {
    return say(en('The skill {skill} can\'t use {model} now ({error}), so the chat\'s model does its steps.'), { skill: v.name, model: words, error: (err as Error).message.replace(/\s+/g, ' ').slice(0, 120) });
  }
}

/**
 * Once per step, before the model is called: a skill loaded in this turn that names its own model moves
 * the rest of the turn to that model (the chat's chain stays behind it). Returns the new route, or
 * undefined to keep the current one. A model it can't use: one notice, and the turn stays as it is.
 */
export function* skillModelStep(app: AppContext, conv: Conversation, st: SkillModelTurn | undefined, turnSkills: Set<string>, cur: { provider: ModelChoice['provider']; model: string; chain: ModelChoice[]; ci: number }): Generator<ChatEvent, { provider: ModelChoice['provider']; model: string; chain: ModelChoice[]; ci: number } | undefined> {
  const skills = app.skills;
  if (!skills || !st) return undefined;
  const fresh = [...turnSkills].filter((n) => !st.before.has(n));
  for (const name of [...fresh, ...usedThisTurn(app, conv.id, st)]) {
    if (st.seen.has(name)) continue;
    st.seen.add(name);
    const v = skills.resolve(name);
    const r = v ? useSkillModel(app, conv, v) : undefined;
    if (!r) continue;
    if ('note' in r) {
      debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: skill ${name}: ${r.note}`);
      app.store.addMessage(conv.id, 'notice', `fallback:${r.note}`, { key: r.key, params: r.params });
      yield { type: 'notice', kind: 'fallback', text: r.note, key: r.key, params: r.params };
      continue;
    }
    const c = r.choice;
    if (c.provider.config.id === cur.provider.config.id && c.model === cur.model) return undefined;
    debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: skill ${name} runs on ${c.provider.config.label} (${c.model}); was ${cur.provider.config.label} (${cur.model})`);
    const rest = cur.chain.slice(cur.ci).filter((x) => !(x.provider.config.id === c.provider.config.id && x.model === c.model));
    return { provider: c.provider, model: c.model, chain: [c, ...rest], ci: 0 };
  }
  return undefined;
}
